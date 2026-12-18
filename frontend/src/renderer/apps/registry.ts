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
    id: 'ai-gateway',
    name: 'AI Gateway',
    nameZh: 'AI 网关',
    description: 'Models, users, quotas, logs & API test',
    descriptionZh: '模型映射、用户配额、日志与接口压测',
    adminOnly: true,
  },
];
