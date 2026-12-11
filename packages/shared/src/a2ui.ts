/** A2UI v1.0 相关共享类型（与官方 SDK 对齐的轻量定义） */

export interface A2UICatalogComponent {
  name: string;
  description?: string;
}

export interface A2UICatalog {
  catalogId: string;
  instructions?: string;
  components: string[];
  functions: string[];
}

export interface A2UIRenderRequest {
  catalogId: string;
  instruction: string;
  data?: unknown;
}

export interface A2UIAction {
  surfaceId: string;
  name: string;
  payload: unknown;
}

export const ZAGENT_CATALOG_ID =
  "https://zagent.dev/catalogs/basic/v1/catalog.json";

export const BASIC_COMPONENTS = [
  "Row",
  "Column",
  "List",
  "Card",
  "Tabs",
  "Modal",
  "Divider",
  "Text",
  "Image",
  "Icon",
  "Button",
  "TextField",
  "CheckBox",
  "ChoicePicker",
  "Slider",
  "DateTimeInput",
] as const;

export const BASIC_FUNCTIONS = [
  "formatString",
  "formatNumber",
  "formatCurrency",
  "formatDate",
  "pluralize",
  "required",
  "regex",
  "length",
  "numeric",
  "email",
  "openUrl",
  "and",
  "or",
  "not",
] as const;
