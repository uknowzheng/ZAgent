import { z } from "zod";

const skillInputSchema = z.object({
  type: z.enum(["string", "number", "boolean", "json"]),
  required: z.boolean().optional(),
  default: z.unknown().optional(),
  description: z.string().optional(),
});

const httpStepSchema = z.object({
  id: z.string().min(1),
  type: z.literal("http"),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
  url: z.string().min(1),
  headers: z.record(z.string()).optional(),
  body: z.unknown().optional(),
  auth: z.enum(["github", "feishu"]).optional(),
  allowDomain: z.array(z.string().min(1)).min(1),
});

const llmStepSchema = z.object({
  id: z.string().min(1),
  type: z.literal("llm"),
  model: z.string().optional(),
  prompt: z.string().min(1),
  maxOutputTokens: z.number().int().positive().optional(),
});

const transformStepSchema = z.object({
  id: z.string().min(1),
  type: z.literal("transform"),
  expression: z.string().min(1),
  from: z.string().optional(),
});

const a2uiStepSchema = z.object({
  id: z.string().min(1),
  type: z.literal("a2ui"),
  catalog: z.string().min(1),
  instruction: z.string().optional(),
});

const outputStepSchema = z.object({
  id: z.string().min(1),
  type: z.literal("output"),
  from: z.string().min(1),
});

export const skillStepSchema = z.discriminatedUnion("type", [
  httpStepSchema,
  llmStepSchema,
  transformStepSchema,
  a2uiStepSchema,
  outputStepSchema,
]);

export type SkillStep = z.infer<typeof skillStepSchema>;

export const skillManifestSchema = z
  .object({
    name: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-z0-9][a-z0-9-_]*$/, "name must be lowercase kebab/snake case"),
    description: z.string().max(500).optional(),
    version: z.number().int().positive().default(1),
    inputs: z.record(skillInputSchema).default({}),
    steps: z.array(skillStepSchema).min(1),
  })
  .superRefine((manifest, ctx) => {
    const ids = new Set<string>();
    for (const step of manifest.steps) {
      if (ids.has(step.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate step id: ${step.id}`,
          path: ["steps"],
        });
      }
      ids.add(step.id);
    }
  });

export type SkillManifest = z.infer<typeof skillManifestSchema>;

export const skillRunArgsSchema = z.object({
  name: z.string().min(1),
  inputs: z.record(z.unknown()).default({}),
});

export type SkillRunArgs = z.infer<typeof skillRunArgsSchema>;
