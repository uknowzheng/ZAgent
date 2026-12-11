/**
 * R2 虚拟文件系统执行环境。
 *
 * pi-durable 的 ExecutionEnv 接口以安装版本为准，M3 时补齐精确适配。
 * 这里先定义最小能力：read / write / remove / list。
 */
export class R2ExecutionEnv {
  readonly id: string;

  constructor(
    private readonly bucket: R2Bucket,
    private readonly base: string,
  ) {
    this.id = base;
  }

  /** 把虚拟路径映射到 R2 key，阻止路径穿越 */
  key(path: string): string {
    const clean = path.replace(/^\/+/, "");
    const parts = clean.split("/");
    if (parts.some((p) => p === "..")) throw new Error("path traversal detected");

    const base = this.base.replace(/^\/+|\/+$/g, "");
    const rest = parts.filter((p) => p !== "" && p !== ".").join("/");
    return rest ? `${base}/${rest}` : base;
  }

  async read(path: string): Promise<ArrayBuffer | null> {
    const obj = await this.bucket.get(this.key(path));
    return obj ? await obj.arrayBuffer() : null;
  }

  async write(path: string, data: ArrayBuffer | string): Promise<void> {
    await this.bucket.put(this.key(path), data);
  }

  async remove(path: string): Promise<void> {
    await this.bucket.delete(this.key(path));
  }

  async list(prefix = ""): Promise<Array<R2Object>> {
    const result = await this.bucket.list({ prefix: this.key(prefix) });
    return result.objects;
  }
}
