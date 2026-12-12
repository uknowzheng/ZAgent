import { expect, test } from "@playwright/test";

test.describe("auth pages smoke", () => {
  test("login page renders the sign-in form", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "ZAgent" })).toBeVisible();
    await expect(page.getByPlaceholder("you@example.com")).toBeVisible();
    await expect(page.getByPlaceholder("••••••••")).toBeVisible();
    await expect(page.getByRole("button", { name: "登录" })).toBeEnabled();
    await expect(page.getByRole("link", { name: "注册" })).toBeVisible();
  });

  test("register page renders the sign-up form", async ({ page }) => {
    await page.goto("/register");
    await expect(page.getByRole("heading", { name: "创建账号" })).toBeVisible();
    await expect(page.getByPlaceholder("you@example.com")).toBeVisible();
    await expect(page.getByPlaceholder("至少 6 位")).toBeVisible();
    await expect(page.getByRole("button", { name: "注册" })).toBeEnabled();
  });

  test("root redirects into the app shell", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/chat($|\?)/);
  });
});

test.describe("settings dialog smoke", () => {
  test("opens as a modal with a section menu and switches pages", async ({ page }) => {
    await page.goto("/chat");
    await page.getByRole("button", { name: /设置/ }).click();

    const dialog = page.getByRole("dialog", { name: "Agent 设置" });
    await expect(dialog).toBeVisible();
    // 左侧菜单栏目
    await expect(dialog.getByRole("button", { name: /账号/ })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /工作区/ })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /第三方授权/ })).toBeVisible();
    // 点击「Agent 设置」默认进入 Agent 列表页
    await expect(dialog.getByText("Agent 列表")).toBeVisible();

    // 切到 Skills 页：左侧列表 + 右侧配置（与 Agent 设置同一两栏布局）
    await dialog.getByRole("button", { name: /Skills/ }).click();
    await expect(dialog.getByRole("heading", { name: "Skills" }).first()).toBeVisible();
    await expect(dialog.getByText("Skill 列表")).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByPlaceholder("skill-name")).toBeVisible();

    // 切到 MCP 页：同样是左侧列表 + 右侧配置
    await dialog.getByRole("button", { name: /MCP Server/ }).click();
    await expect(dialog.getByText("MCP 列表")).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByPlaceholder("https://example.com/mcp")).toBeVisible();

    // Esc 关闭弹窗，回到聊天页
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/chat($|\?)/);
  });

  test("legacy /settings redirects to /chat and opens the dialog", async ({ page }) => {
    await page.goto("/settings");
    await expect(page).toHaveURL(/\/chat\?settings=agents$/);
    await expect(page.getByRole("dialog", { name: "Agent 设置" })).toBeVisible();
  });

  test("settings menu has 模型登录 section (pi-ai providers)", async ({ page }) => {
    await page.goto("/chat?settings=model-auth");
    const dialog = page.getByRole("dialog", { name: "Agent 设置" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: /模型登录/ })).toBeVisible();
    // 面板静态引导文案（目录加载失败/未登录时也应可见）
    await expect(dialog.getByText(/支持 pi-ai 内置 Provider 的全部模型/)).toBeVisible({ timeout: 30_000 });
  });
});

test.describe("workspace tree smoke", () => {
  test("default root in tree, create via name dialogs, no workspace header bar", async ({ page }) => {
    await page.goto("/chat");

    // 工作区头栏已移除，不再展示
    await expect(page.getByText("工作区", { exact: true })).toHaveCount(0);
    // 没有上传入口
    await expect(page.getByRole("button", { name: "上传", exact: true })).toHaveCount(0);

    // 默认根目录常驻在文件树上，悬停出现新建入口
    const rootRow = page.getByRole("treeitem", { name: /根目录/ }).first();
    await expect(rootRow).toBeVisible();
    await rootRow.hover();

    // 新建会话：弹窗输入名字，取消关闭
    await page.getByRole("button", { name: "+会话" }).click();
    const sessionDialog = page.getByRole("dialog", { name: "新建会话" });
    await expect(sessionDialog).toBeVisible();
    await expect(sessionDialog.getByPlaceholder("新会话（留空使用默认名称）")).toBeVisible();
    await sessionDialog.getByRole("button", { name: "取消" }).click();
    await expect(sessionDialog).toBeHidden();

    // 新建文件夹：弹窗输入名字，Esc 取消关闭
    await rootRow.hover();
    await page.getByRole("button", { name: "+夹" }).click();
    const folderDialog = page.getByRole("dialog", { name: "新建文件夹" });
    await expect(folderDialog).toBeVisible();
    await folderDialog.getByPlaceholder("例如：项目资料").fill("我的文件夹");
    await page.keyboard.press("Escape");
    await expect(folderDialog).toBeHidden();
  });
});

test.describe("settings forms smoke", () => {
  test("imports a skill JSON file with live validation; mcp headers and agent model fields present", async ({ page }) => {
    await page.goto("/chat?settings=skills");
    const dialog = page.getByRole("dialog", { name: "Agent 设置" });
    await expect(dialog).toBeVisible();

    // Skill 导入 / 模板入口
    await expect(dialog.getByRole("button", { name: "导入 JSON 文件" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "下载模板" })).toBeVisible();

    // 上传一个合法 manifest：应填入编辑区、带入名称、通过实时校验
    const manifest = {
      name: "demo-import",
      version: 1,
      inputs: {},
      steps: [{ id: "out", type: "output", from: "inputs" }],
    };
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "demo.skill.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(manifest), "utf-8"),
    });
    await expect(dialog.getByText(/已导入/)).toBeVisible();
    await expect(dialog.getByPlaceholder(/skill-name/)).toHaveValue("demo-import");
    await expect(dialog.getByText(/格式有效/)).toBeVisible();

    // MCP 请求头输入框
    await dialog.getByRole("button", { name: /MCP Server/ }).click();
    await expect(dialog.getByPlaceholder(/请求头 JSON/)).toBeVisible();

    // Agent 设置：左侧 Agent 列表 + 右侧配置；冒烟环境无后端时列表为空，点「+ 新建」进入表单
    await dialog.getByRole("button", { name: /Agent 设置/ }).click();
    await expect(dialog.getByText("Agent 列表")).toBeVisible();
    await dialog.getByRole("button", { name: "+ 新建" }).click();
    // 模型 Combobox：打开面板可选择推荐模型，也可输入自定义模型 ID
    const modelCombobox = dialog.getByRole("combobox", { name: "模型" });
    await expect(modelCombobox).toBeVisible();
    await expect(modelCombobox).toContainText("平台默认");
    // 模型字段明确提示：下拉选中不落库，需点保存按钮才生效
    await expect(dialog.getByText(/选中只是改表单/)).toBeVisible();
    await modelCombobox.click();
    // Popover 面板经 Portal 渲染到 Dialog 之外，用 page 级定位。
    await expect(page.getByPlaceholder(/搜索已登录 Provider 的模型/)).toBeVisible();
    await expect(page.getByText("openai/gpt-4.1-mini")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog.getByText(/启用工具（12\/12）/)).toBeVisible();
    await expect(dialog.getByRole("checkbox", { name: "读取文件" })).toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: "Skill 列表" })).toBeChecked();
    // 已加载 Skill / MCP 勾选器（新建子 Agent 表单默认展示；无条目时显示空态文案）
    await expect(dialog.getByText(/已加载 Skill（已选 \d+\/\d+ 个已启用）/)).toBeVisible();
    await expect(dialog.getByText(/已加载 MCP（已选 \d+\/\d+ 个已启用）/)).toBeVisible();
  });
});
