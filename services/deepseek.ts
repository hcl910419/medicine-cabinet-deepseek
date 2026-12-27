
import { ExtractResult, FamilyMember, ChatMessage, Medicine } from "../types";
import { db } from "./db";

/**
 * DeepSeek API 适配层
 * - 视觉识别 / 结构化提取：deepseek-flash（官方 Vision，OpenAI 兼容 image_url）
 * - 联网检索：独立 Search API（POST /v1/tools/search）
 * - 密钥仍由「我的 -> AI 密钥」页管理，只存在浏览器本地
 */
const CHAT_URL = 'https://api.deepseek.com/chat/completions';
const SEARCH_URL = 'https://api.deepseek.com/v1/tools/search';

export const VISION_MODEL = 'deepseek-flash';
export const PRO_MODEL = 'deepseek-v4-pro';

const JSON_EXAMPLE = `{
  "name": "药品通用名",
  "brand": "品牌或生产商",
  "ingredients": "成份",
  "character": "性状",
  "indications": "适应症",
  "specification": "规格",
  "usage": "用法用量",
  "contraindications": "禁忌",
  "adverseReactions": "不良反应",
  "storage": "储藏要求",
  "expiryDate": "YYYY-MM-DD",
  "category": "分类",
  "unit": "最小包装单位",
  "precautions": "注意事项",
  "barcode": "条码数字"
}`;

const cleanBase64 = (b64: string): string => b64.includes(',') ? b64.split(',')[1] : b64;

const imagePart = (b64: string) => ({
  type: 'image_url',
  image_url: { url: `data:image/jpeg;base64,${cleanBase64(b64)}` }
});

function parseJsonObject(text: string): any | null {
  if (!text) return null;
  try {
    const match = text.match(/\{[\s\S]*\}/);
    return match ? JSON.parse(match[0]) : null;
  } catch (e) {
    console.error("JSON 解析失败:", e, text);
    return null;
  }
}

export const deepseekService = {
  /** 动态获取所有可用密钥，活动密钥优先 */
  getAvailableKeys(): string[] {
    const keys: string[] = [];
    const customKeys = db.getApiKeys().filter(k => k.key && k.key.trim() !== '');
    const activeKey = customKeys.find(k => k.isActive);
    if (activeKey) keys.push(activeKey.key.trim());
    customKeys.filter(k => !k.isActive).forEach(k => keys.push(k.key.trim()));

    const envKeys = [process.env.API_KEY, process.env.DEEPSEEK_API_KEY];
    envKeys.forEach(k => {
      if (k && !keys.includes(k.trim())) keys.push(k.trim());
    });
    return keys;
  },

  /** 多密钥自动轮换：额度用尽 / 密钥无效 / 网络错误时切换下一个 */
  async withRetry<T>(fn: (apiKey: string) => Promise<T>): Promise<T> {
    const keys = this.getAvailableKeys();
    if (keys.length === 0) {
      throw new Error("未配置 API 密钥。请在“我的 -> AI 密钥”中添加 DeepSeek API Key。");
    }
    let lastError: any;
    for (let i = 0; i < keys.length; i++) {
      try {
        return await fn(keys[i]);
      } catch (error: any) {
        lastError = error;
        const msg: string = error?.message || "";
        const shouldRetry =
          msg.includes("429") || msg.includes("401") || msg.includes("403") ||
          msg.includes("402") || msg.includes("Failed to fetch") ||
          msg.includes("返回空内容") || msg.includes("QUOTA") || msg.includes("quota");
        if (shouldRetry && i < keys.length - 1) {
          console.warn(`当前密钥 [${i}] 不可用，正在自动切换至下一个密钥重试...`);
          continue;
        }
        throw error;
      }
    }
    throw lastError;
  },

  /** 统一的 Chat Completions 调用 */
  async chat(apiKey: string, body: Record<string, any>): Promise<string> {
    const res = await fetch(CHAT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({ stream: false, ...body })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(`DeepSeek API ${res.status}: ${err?.error?.message || res.statusText}`);
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    if (!text || !String(text).trim()) {
      throw new Error("DeepSeek 返回空内容（JSON 输出可能被拦截），请重试");
    }
    return String(text);
  },

  /**
   * 独立 Search API 联网检索，返回可直接塞进 prompt 的文本上下文。
   * 检索失败不阻断主流程，自动降级为纯视觉识别。
   */
  async search(apiKey: string, query: string): Promise<string> {
    try {
      const res = await fetch(SEARCH_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({ type: 'text', query, count: 5, need_content: true })
      });
      if (!res.ok) {
        console.warn('DeepSeek Search API 返回', res.status);
        return '';
      }
      const data = await res.json();
      const results: any[] = Array.isArray(data?.results) ? data.results : [];
      return results.slice(0, 5).map((r, i) =>
        `[${i + 1}] ${r.title || ''}\n来源: ${r.url || ''}\n${r.summary || r.snippet || ''}\n${typeof r.content === 'string' ? r.content.slice(0, 1200) : ''}`
      ).join('\n\n').slice(0, 8000);
    } catch (e) {
      console.warn('联网检索失败，降级为纯视觉识别', e);
      return '';
    }
  },

  /**
   * 拍照 / 扫码识别药品信息
   * 扫码模式三步：视觉读码 -> Search API 反查药品资料 -> 视觉模型整合输出药品 JSON
   */
  async extractMedicineInfo(base64Image: string, isBarcode: boolean = false): Promise<ExtractResult | null> {
    const medApi = db.getMedicalApiConfig();
    const useMedApi = medApi.isEnabled && medApi.apiKey;

    return this.withRetry(async (apiKey) => {
      let barcode = '';
      let searchContext = '';

      if (isBarcode) {
        const codeText = await this.chat(apiKey, {
          model: VISION_MODEL,
          messages: [{
            role: 'user',
            content: [
              imagePart(base64Image),
              { type: 'text', text: '识别图片中的药品条形码或追溯码数字。只输出 json，格式：{"barcode":"条码数字"}；无法识别则输出 {"barcode":""}。' }
            ]
          }],
          response_format: { type: 'json_object' },
          thinking: { type: 'disabled' },
          max_tokens: 200
        });
        barcode = String(parseJsonObject(codeText)?.barcode || '').trim();
        if (barcode) {
          searchContext = await this.search(apiKey, `"${barcode}" 药品 通用名 规格 适应症 生产厂家 说明书`);
        }
      }

      const prompt = `你是药品信息整理助手。请识别图片中的药品包装文字${searchContext ? '，并结合下方联网检索到的公开资料' : ''}，提取药品信息，只输出一个 json 对象（不要输出 markdown 或解释），字段与示例一致，无法确定的字段留空字符串：

JSON 格式示例：
${JSON_EXAMPLE}

要求：
- expiryDate 统一为 YYYY-MM-DD；包装只印到月份时取该月最后一天。
- indications 用中文简述主治病症/适应症。
- ${useMedApi ? `有专业医药知识库(${medApi.provider})配置，请优先与其对齐。` : ''}
- ${barcode ? `识别到的条码为 ${barcode}，请填入 barcode 字段。` : ''}

${searchContext ? `联网检索资料：\n${searchContext}` : ''}`;

      const text = await this.chat(apiKey, {
        model: VISION_MODEL,
        messages: [{
          role: 'user',
          content: [imagePart(base64Image), { type: 'text', text: prompt }]
        }],
        response_format: { type: 'json_object' },
        thinking: { type: 'disabled' },
        max_tokens: 2048
      });

      const result = parseJsonObject(text);
      if (!result) return null;
      if (barcode && !result.barcode) result.barcode = barcode;
      return result as ExtractResult;
    });
  },

  /** AI 健康助手：基于药箱存量问答，支持图片提问 */
  async askAssistant(
    inventoryContext: string,
    profiles: FamilyMember[],
    history: ChatMessage[],
    selectedMedicines: Medicine[] = [],
    imageB64?: string,
    modelName: string = PRO_MODEL
  ): Promise<string> {
    try {
      return await this.withRetry(async (apiKey) => {
        const profileText = profiles.length
          ? `家庭成员：${profiles.map(p => p.name).join('、')}。`
          : '';
        const system = `你是一个专业的家庭医疗助手。当前家庭药箱中有以下药品：${inventoryContext}。${profileText}在回复时，请结合现有库存给出建议，但要明确告知你不是医生，严重情况请及时就医。回复需专业、简洁、温暖。使用 Markdown 格式让排版清晰。`;

        const historyMsgs = history.slice(-6, -1).map(msg => ({
          role: msg.role === 'model' ? 'assistant' : 'user',
          content: msg.text
        }));
        const lastMsg = history[history.length - 1];
        const userContent: any = imageB64
          ? [{ type: 'text', text: lastMsg.text }, imagePart(imageB64)]
          : lastMsg.text;

        // 图片提问必须使用视觉模型，纯文本问答才允许使用用户选择的高级文本模型
        const model = imageB64 ? VISION_MODEL : (modelName || PRO_MODEL);

        return await this.chat(apiKey, {
          model,
          messages: [
            { role: 'system', content: system },
            ...historyMsgs,
            { role: 'user', content: userContent }
          ],
          max_tokens: 1024
        });
      });
    } catch (error: any) {
      return `❌ 请求出错: ${error.message || '未知错误'}`;
    }
  }
};
