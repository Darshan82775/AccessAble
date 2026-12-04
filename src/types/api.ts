export type ServiceAvailability =
  | 'not_configured'
  | 'unreachable'
  | 'unauthorized'
  | 'connected';

export interface ApiErrorPayload {
  code:
    | 'BACKEND_NOT_CONFIGURED'
    | 'BACKEND_UNREACHABLE'
    | 'UNAUTHORIZED'
    | 'VALIDATION_ERROR'
    | 'NOT_FOUND'
    | 'SERVER_ERROR';
  message: string;
  details?: string;
  status?: number;
}

export interface ApiResponse<T> {
  ok: boolean;
  data?: T;
  error?: ApiErrorPayload;
}

export interface BackendHealthStatus {
  apiGateway: ServiceAvailability;
  supabaseDatabase: ServiceAvailability;
  supabaseAuth: ServiceAvailability;
  supabaseStorage: ServiceAvailability;
  playwrightWorker: ServiceAvailability;
  geminiService: ServiceAvailability;
  githubApp: ServiceAvailability;
  diagnostics?: {
    apiGateway?: string;
    supabaseDatabase?: string;
    playwrightWorker?: string;
  };
  checkedAt?: string;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
