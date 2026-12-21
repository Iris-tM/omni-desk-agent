export type ThemeId = 'apple-light' | 'apple-dark' | 'astrolabe' | 'snow' | 'vermilion' | 'noel' | 'starlight';
export type LightThemeId = 'apple-light' | 'snow' | 'vermilion';
export type DarkThemeId = 'apple-dark' | 'astrolabe' | 'noel' | 'starlight';
export type ColorMode = 'light' | 'dark' | 'system';

export interface ThemeMeta {
  id: ThemeId;
  category: 'light' | 'dark';
  code: string;
  name: string;
  subtitle: string;
  previewBg: string;
}

export const PRISM_THEMES: ThemeMeta[] = [
  {
    id: 'apple-light',
    category: 'light',
    code: '00',
    name: 'Classic White',
    subtitle: 'Apple Classic Pure White',
    previewBg: '#FFFFFF',
  },
  {
    id: 'snow',
    category: 'light',
    code: '02',
    name: 'Glacial Snow',
    subtitle: 'Apple Light + Ice-Blue Frost',
    previewBg: 'radial-gradient(circle, #FFFFFF 0%, #F7F9FC 58%, #ECF2FA 100%)',
  },
  {
    id: 'vermilion',
    category: 'light',
    code: '03',
    name: 'Vermilion Seal',
    subtitle: 'Editorial Warm Rice-Paper',
    previewBg: 'radial-gradient(circle, #FFFFFF 0%, #F7F4EE 58%, #E7E1D7 100%)',
  },
  {
    id: 'apple-dark',
    category: 'dark',
    code: '00',
    name: 'Classic Black',
    subtitle: 'Apple Classic Matte Dark',
    previewBg: '#1C1C1E',
  },
  {
    id: 'astrolabe',
    category: 'dark',
    code: '01',
    name: 'Astrolabe',
    subtitle: 'Apple Space Black Dark',
    previewBg: 'radial-gradient(circle, #121215 0%, #08080A 58%, #000000 100%)',
  },
  {
    id: 'noel',
    category: 'dark',
    code: '04',
    name: 'Pine Noel',
    subtitle: 'OLED Deep Pine-Black',
    previewBg: 'radial-gradient(circle, #0C1712 0%, #050B08 58%, #010302 100%)',
  },
  {
    id: 'starlight',
    category: 'dark',
    code: '05',
    name: 'Starlight Tree',
    subtitle: 'Silver Particle Night',
    previewBg: 'radial-gradient(circle, #141821 0%, #07090D 58%, #000000 100%)',
  },
];

export const ALL_CAPABILITIES = [
  'llm',
  'image',
  'video',
  'speech',
  'decisions',
  'embedding',
] as const;

export type ModelCapability = (typeof ALL_CAPABILITIES)[number];

export const CAPABILITY_LABELS: Record<string, string> = {
  llm: 'Text',
  image: 'Image',
  video: 'Video',
  speech: 'Speech',
  decisions: 'Decisions',
  embedding: 'Embeddings',
};

export interface ModelOption {
  id: string;
  provider: string;
  displayName: string;
  capability: string;
  capabilities?: string[];
  healthStatus?: 'ok' | 'rate_limited' | 'error' | 'unavailable';
  healthReason?: string;
}

export interface ToolStepItem {
  id: string;
  toolName: string;
  arguments: Record<string, unknown>;
  status: 'running' | 'success' | 'error' | 'denied' | 'loop_blocked';
  output?: string;
  durationMs?: number;
  spillPath?: string | null;
}

export type MessageSegment =
  | { type: 'text'; text: string }
  | { type: 'tools'; steps: ToolStepItem[] };

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  images?: string[];
  thinking?: string;
  toolSteps?: ToolStepItem[];
  segments?: MessageSegment[];
  modelId?: string;
  createdAt: string;
}

export interface Conversation {
  id: string;
  title: string;
  modelId: string;
  updatedAt: string;
  messages: ChatMessage[];
}

export const DEFAULT_MODELS: ModelOption[] = [
  { id: 'gemini-2.5-flash', provider: 'Google Gemini', displayName: 'Gemini 2.5 Flash', capability: 'llm' },
  { id: 'deepseek-chat', provider: 'DeepSeek', displayName: 'DeepSeek Chat', capability: 'llm' },
  { id: 'gpt-4o', provider: 'OpenAI', displayName: 'GPT-4o', capability: 'llm' },
];

export const INITIAL_CONVERSATIONS: Conversation[] = [
  {
    id: 'conv-welcome',
    title: '桌面端 Agent 架构与主界面预览',
    modelId: 'gemini-2.5-flash',
    updatedAt: new Date().toISOString(),
    messages: [
      {
        id: 'm-1',
        role: 'user',
        content: '介绍一下当前桌面端 Agent 的主界面布局和主题系统。',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'm-2',
        role: 'assistant',
        modelId: 'gemini-2.5-flash',
        thinking:
          '检查 docs/prd-chat-ui.md 与 prism-alabaster-ui 规范：\n1. 两栏可折叠布局（左侧会话管理 + 右侧主对话区）\n2. 四套经典主题（天体星仪 / 冰蓝雪境 / 宣纸朱印 / 圣诞松影）\n3. 主题切换收敛在 设置 > Appearance > Theme 中',
        content:
          '当前主界面采用 **两栏可折叠布局**（类 Antigravity 桌面端）与 **Prism Alabaster UI** 四套经典主题：\n\n- **左侧栏**：新建对话、历史会话列表（支持重命名/删除）、底部当前用户角色与「设置」入口。\n- **右侧主区**：流式对话区（Markdown、代码高亮、Thinking 折叠块）+ 多行输入区与模型切换器。\n- **内置应用切换栏**：位于聊天输入框下方，支持一键折叠/隐藏。\n- **四套经典主题**：点击左下角 `设置 → Appearance → Theme` 即可切换 **天体星仪 / 冰蓝雪境 / 宣纸朱印 / 圣诞松影**。',
        createdAt: new Date().toISOString(),
      },
    ],
  },
];
