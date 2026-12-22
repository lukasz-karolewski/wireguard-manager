export enum ActionType {
  CREATE = "create",
  DELETE = "delete",
  DEPLOY = "deploy",
  ENROLL = "enroll",
  REVOKE = "revoke",
  ROTATE_CREDENTIAL = "rotate_credential",
  UPDATE = "update",
  UPDATE_AGENT = "update_agent",
}

export enum ClientConfigType {
  allTraffic = "allTraffic",
  allTrafficDNS = "allTrafficDNS",
  allTrafficPiholeDNS = "allTrafficPiholeDNS",

  localOnly = "localOnly",
  localOnlyDNS = "localOnlyDNS",
  localOnlyPiholeDNS = "localOnlyPiholeDNS",
}

export function clientConfigToString(type: ClientConfigType): string {
  switch (type) {
    case ClientConfigType.allTraffic: {
      return "redirect all";
    }
    case ClientConfigType.allTrafficDNS: {
      return "redirect all, dns";
    }
    case ClientConfigType.allTrafficPiholeDNS: {
      return "redirect all, pihole";
    }
    case ClientConfigType.localOnly: {
      return "local only";
    }
    case ClientConfigType.localOnlyDNS: {
      return "local only, dns";
    }
    case ClientConfigType.localOnlyPiholeDNS: {
      return "local only, pihole";
    }
  }
}
