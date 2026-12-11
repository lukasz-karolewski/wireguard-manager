import "server-only";
import { z } from "zod";

import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";

const SettingsValues = z.enum(["agent_endpoint", "wg_network"]);

/**
 * Base URL agents use to reach the master through the WireGuard tunnel, e.g. `http://172.16.1.1:8888`.
 * Origin only (no path or credentials); stored without a trailing slash.
 */
const agentEndpointSchema = z
  .url({ protocol: /^https?$/ })
  .refine((value) => {
    const url = new URL(value);
    return url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password;
  }, "Must be a base URL like http://<hub-tunnel-ip>:8888")
  .transform((value) => new URL(value).origin);
const ipWithCidrSchema = z.string().refine(
  (value) => {
    const [ip, cidr] = value.split("/");
    const ipParts = ip.split(".").map(Number);
    const cidrNumber = Number(cidr);

    const isIpValid = ipParts.length === 4 && ipParts.every((part) => part >= 0 && part <= 255);
    const isCidrValid = cidrNumber >= 0 && cidrNumber <= 32;

    return isIpValid && isCidrValid;
  },
  {
    error: "Invalid IP address with CIDR notation",
  },
);

export const settingsRouter = createTRPCRouter({
  getAllSettings: protectedProcedure.query(async ({ ctx }) => {
    const settingsArray = await ctx.db.settings.findMany();

    const settingsObject = Object.fromEntries(
      Object.entries(SettingsValues.enum).map(([key, value]) => {
        return [key, settingsArray.find((setting) => setting.name === value)?.value];
      }),
    );

    return settingsObject;
  }),

  set_agent_endpoint: protectedProcedure
    .input(z.object({ value: agentEndpointSchema }))
    .mutation(async ({ ctx, input }) => {
      return ctx.db.settings.upsert({
        create: { name: SettingsValues.enum.agent_endpoint, value: input.value },
        update: { value: input.value },
        where: { name: SettingsValues.enum.agent_endpoint },
      });
    }),

  set_wg_network: protectedProcedure
    .input(
      z.object({
        value: ipWithCidrSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const newSetting = await ctx.db.settings.upsert({
        create: {
          name: SettingsValues.enum.wg_network,
          value: input.value,
        },
        update: {
          value: input.value,
        },
        where: {
          name: SettingsValues.enum.wg_network,
        },
      });

      return newSetting;
    }),
});
