import { describe, expect, it } from "vitest";
import {
  attachmentKind,
  clipboardFiles,
  normalizeAttachmentName,
  splitFileName,
} from "./attachments";

describe("splitFileName", () => {
  it("splits base name and uppercase extension", () => {
    expect(splitFileName("季度报告.pdf")).toEqual({ base: "季度报告", ext: "PDF" });
    expect(splitFileName("archive.tar.gz")).toEqual({ base: "archive.tar", ext: "GZ" });
    expect(splitFileName("photo.PNG")).toEqual({ base: "photo", ext: "PNG" });
  });

  it("treats missing extension and dotfiles as extensionless", () => {
    expect(splitFileName("README")).toEqual({ base: "README", ext: "" });
    expect(splitFileName(".gitignore")).toEqual({ base: ".gitignore", ext: "" });
    expect(splitFileName("notes.")).toEqual({ base: "notes.", ext: "" });
  });
});

describe("normalizeAttachmentName", () => {
  it("keeps a normal file name untouched", () => {
    expect(normalizeAttachmentName("方案.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe("方案.docx");
  });

  it("names nameless clipboard images by index with the mime extension", () => {
    expect(normalizeAttachmentName("", "image/png", 0)).toBe("粘贴图片1.png");
    expect(normalizeAttachmentName("image", "image/jpeg", 1)).toBe("粘贴图片2.jpg");
  });

  it("appends the mime extension when a named file lacks one", () => {
    expect(normalizeAttachmentName("我的截图", "image/png")).toBe("我的截图.png");
    expect(normalizeAttachmentName("合同", "application/pdf")).toBe("合同.pdf");
  });
});

describe("attachmentKind", () => {
  it("classifies images vs other files", () => {
    expect(attachmentKind("image/png")).toBe("image");
    expect(attachmentKind("application/pdf")).toBe("file");
  });
});

describe("clipboardFiles", () => {
  const fakeFile = (name: string, type: string, size = 10) =>
    ({ name, type, size, lastModified: 1 }) as File;

  it("returns files from the files list", () => {
    const file = fakeFile("a.png", "image/png");
    expect(clipboardFiles({ files: [file], items: [] })).toEqual([file]);
  });

  it("falls back to file items when files is empty (screenshot paste)", () => {
    const file = fakeFile("shot.png", "image/png");
    const items = [
      { kind: "string", type: "text/plain", getAsFile: () => null },
      { kind: "file", type: "image/png", getAsFile: () => file },
    ];
    expect(clipboardFiles({ files: [], items })).toEqual([file]);
  });

  it("dedupes the same file appearing twice", () => {
    const file = fakeFile("a.png", "image/png");
    expect(clipboardFiles({ files: [file, file] })).toEqual([file]);
  });

  it("returns empty for text-only paste and null sources", () => {
    expect(clipboardFiles({ files: [], items: [{ kind: "string", type: "text/plain" }] })).toEqual([]);
    expect(clipboardFiles(null)).toEqual([]);
    expect(clipboardFiles(undefined)).toEqual([]);
  });
});
