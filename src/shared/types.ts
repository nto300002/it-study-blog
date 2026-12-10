export type PostStatus = "draft" | "published";
export type AssetKind = "thumbnail" | "image";
export type LayoutMode = "split" | "stacked";

export interface PostSummary {
  id: string;
  slug: string;
  title: string;
  description: string;
  thumbnail_asset_id: string | null;
  total_pages: number;
  status: PostStatus;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  tags: string[];
  documented_pages_count?: number;
}

export interface PostDetail extends PostSummary {
  original_filename: string | null;
  file_size_bytes: number;
  has_pdf: boolean;
  documented_pages: number[];
}

export interface PostPageItem {
  id: string;
  post_id: string;
  page_number: number;
  markdown_content: string;
  updated_at: string;
}

export interface PostAssetItem {
  id: string;
  post_id: string;
  kind: AssetKind;
  mime_type: string;
  size_bytes: number;
  created_at: string;
}

export interface AdminPostDetail extends PostDetail {
  pages: PostPageItem[];
  assets: PostAssetItem[];
}

export interface PublicSettings {
  site_title: string;
  site_subtitle: string;
  author_name: string;
  author_bio: string;
  github_url: string;
  x_url: string;
  default_layout: LayoutMode;
}

export interface AdminStats {
  published_posts: number;
  draft_posts: number;
  total_pages_documented: number;
  total_storage_bytes: number;
}

export interface SessionInfo {
  id: string;
  user_agent: string;
  expires_at: string;
  created_at: string;
  is_current: boolean;
}

export interface AdminMe {
  authenticated: boolean;
  user?: {
    id: string;
    username: string;
  };
}

export interface MfaStatus {
  enabled: boolean;
  recovery_codes_remaining: number;
  whitelist: string[];
}

export interface PostExportPayload {
  slug: string;
  title: string;
  description: string;
  tags: string[];
  total_pages: number;
  status: PostStatus;
  published_at: string | null;
  updated_at: string;
  url: string;
  has_pdf: boolean;
  original_filename: string | null;
  pages: Array<{
    page_number: number;
    markdown_content: string;
    updated_at: string;
  }>;
  assets: Array<{
    id: string;
    mime_type: string;
    size_bytes: number;
  }>;
  combined_markdown: string;
}

export interface PasskeyItem {
  id: string;
  label: string;
  device_type: string;
  backed_up: boolean;
  created_at: string;
  last_used_at: string | null;
}
