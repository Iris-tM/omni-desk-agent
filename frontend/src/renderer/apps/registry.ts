export interface BuiltInAppMeta {
  id: string;
  name: string;
  nameZh: string;
  description: string;
  descriptionZh: string;
  adminOnly?: boolean;
}

export const BUILT_IN_APPS: BuiltInAppMeta[] = [
  {
    id: 'knowledge-base',
    name: 'Knowledge Base',
    nameZh: '知识库',
    description: 'Local RAG with Qdrant, hybrid search & trace graph',
    descriptionZh: '基于 Qdrant 本地向量库的文档解析与 RAG 问答',
    adminOnly: false,
  },
  {
    id: 'ai-gateway',
    name: 'AI Gateway',
    nameZh: 'AI 网关',
    description: 'Models, users, quotas, logs & API test',
    descriptionZh: '模型映射、用户配额、日志与接口压测',
    adminOnly: true,
  },
];
