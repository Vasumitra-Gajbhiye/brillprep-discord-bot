/**
 * Enough of Discord to run the real bot without a connection. The real
 * discord.js client sends its real requests to this class, which applies the
 * limits in Discord's documentation and keeps what each person would see.
 */
import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  ButtonStyle,
  ComponentType,
  InteractionType,
  MessageFlags,
  PermissionFlagsBits,
  type APIComponentInContainer,
  type APIEmbed,
  type APIMessageTopLevelComponent,
  type Client,
} from "discord.js";

export const APP = "700000000000000001";
export const GUILD = "200000000000000001";
export const CHANNEL = "300000000000000001";
export const HOST_ROLE = "400000000000000001";

type Body = {
  flags?: number;
  content?: string | null;
  embeds?: APIEmbed[];
  components?: APIMessageTopLevelComponent[];
  allowed_mentions?: { parse?: string[] };
  nonce?: string;
  enforce_nonce?: boolean;
};

export type Message = {
  id: string;
  flags: number;
  content: string;
  embeds: APIEmbed[];
  components: APIMessageTopLevelComponent[];
  /** Null for a public message. */
  onlyFor: string | null;
  /** Discord's "thinking" state, before the first edit. */
  thinking: boolean;
  /** The message whose button this private message answers. */
  replyTo: string | null;
  command: string | null;
  /** Who used the command or button this answers. Null for a message just posted. */
  startedBy: string | null;
  /** The first reply this one follows, if it isn't the first itself. */
  followsUp: string | null;
  nonce?: string;
  author: string;
};

type Interaction = {
  user: string;
  source: string | null;
  command: string | null;
  acknowledged: boolean;
  original: string | null;
  /** Discord stops waiting three seconds after the click. */
  deadline: number;
};

export type Call = { method: string; path: string; body: Body & { type?: number; data?: Body } };

class Rejected extends Error {
  constructor(
    readonly status: number,
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}
const invalid = (message: string) => new Rejected(400, 50035, message);

type AnyComponent = APIMessageTopLevelComponent | APIComponentInContainer;

type Control = {
  type: ComponentType;
  style?: ButtonStyle;
  custom_id?: string;
  url?: string;
  label?: string;
  disabled?: boolean;
  options?: { value: string; label: string }[];
};

/** Every component in the message, with rows and boxes opened up. */
export function flatten(components: readonly AnyComponent[]): AnyComponent[] {
  return components.flatMap((component) => [
    component,
    ...("components" in component ? flatten(component.components as AnyComponent[]) : []),
  ]);
}

function check(message: Message): void {
  const layout = (message.flags & MessageFlags.IsComponentsV2) !== 0;
  const all = flatten(message.components);
  if (layout) {
    if (message.content || message.embeds.length) throw invalid("Layout allows components only");
    if (all.length > 40) throw invalid("More than 40 components");
    let characters = 0;
    for (const component of all) {
      if (component.type === ComponentType.TextDisplay) {
        if (!component.content.trim()) throw invalid("Empty text");
        characters += component.content.length;
      }
      if (component.type === ComponentType.MediaGallery) {
        for (const item of component.items) {
          if (!item.media.url.startsWith("http")) throw invalid("Bad media URL");
          if (!item.description) throw invalid("This test needs alt text on every picture");
          if (item.description.length > 1024) throw invalid("Alt text too long");
        }
      }
    }
    if (characters > 4000) throw invalid("More than 4000 characters");
  } else {
    if (!message.content && !message.embeds.length) throw new Rejected(400, 50006, "Empty message");
    if (message.content.length > 2000) throw invalid("Content too long");
    if (message.components.some(({ type }) => type !== ComponentType.ActionRow)) {
      throw invalid("Needs the layout flag");
    }
    let total = 0;
    for (const { description = "", author, footer } of message.embeds) {
      if (description.length > 4096) throw invalid("Description too long");
      total += description.length + (author?.name.length ?? 0) + (footer?.text.length ?? 0);
    }
    if (total > 6000) throw invalid("Embeds too long");
  }
  const ids = new Set<string>();
  for (const component of all) {
    if (component.type === ComponentType.ActionRow && component.components.length > 5) {
      throw invalid("More than 5 buttons in a row");
    }
    const { type, style, custom_id: id, label, url, options } = component as unknown as Control;
    if (label && label.length > 80) throw invalid("Label too long");
    if (type === ComponentType.Button) {
      const isLink = style === ButtonStyle.Link;
      if (isLink !== (url !== undefined) || isLink === (id !== undefined)) {
        throw invalid("A button has a link or an ID, never both");
      }
      if (url && (!url.startsWith("https://") || url.length > 512)) throw invalid("Bad link");
    }
    if (options) {
      if (options.length < 1 || options.length > 25) throw invalid("1 to 25 options");
      if (new Set(options.map(({ value }) => value)).size < options.length) {
        throw invalid("Option value used twice");
      }
      if (options.some((option) => !option.label || option.label.length > 100)) {
        throw invalid("Bad option label");
      }
    }
    if (id === undefined) continue;
    if (id.length < 1 || id.length > 100) throw invalid("Bad custom ID length");
    if (ids.has(id)) throw invalid("Custom ID used twice");
    ids.add(id);
  }
}

const person = (id: string) => ({ id, username: "student", discriminator: "0", avatar: null });

/** Discord's `interaction_metadata`, which a message that was just posted doesn't have. */
const metadata = ({ startedBy, followsUp, replyTo }: Message) =>
  startedBy && {
    interaction_metadata: {
      id: "900000000000000000",
      type: replyTo ? InteractionType.MessageComponent : InteractionType.ApplicationCommand,
      user: person(startedBy),
      authorizing_integration_owners: {},
      ...(followsUp ? { original_response_message_id: followsUp } : {}),
      ...(replyTo ? { interacted_message_id: replyTo } : {}),
    },
  };

/** What Discord sends back: every component has an ID and every picture a proxy. */
function asSentBack(message: Message): object {
  let id = 0;
  const fill = (component: AnyComponent): AnyComponent => {
    const copy = { ...component, id: (id += 1) } as Record<string, unknown>;
    if (component.type === ComponentType.MediaGallery) {
      copy.items = component.items.map((item) => ({
        ...item,
        spoiler: false,
        media: { ...item.media, proxy_url: `https://media.example/${id}`, width: 1, height: 1 },
      }));
    }
    if ("components" in component) {
      copy.components = (component.components as AnyComponent[]).map(fill);
    }
    return copy as unknown as AnyComponent;
  };
  return {
    id: message.id,
    channel_id: CHANNEL,
    author: { id: message.author, username: "someone", discriminator: "0", avatar: null },
    type: 0,
    timestamp: "2030-01-07T15:00:00.000Z",
    edited_timestamp: null,
    tts: false,
    pinned: false,
    mention_everyone: false,
    mentions: [],
    mention_roles: [],
    attachments: [],
    flags: message.flags,
    content: message.content,
    embeds: message.embeds.map((embed) => ({ type: "rich", ...embed })),
    components: message.components.map(fill),
    ...metadata(message),
  };
}

export class FakeDiscord {
  readonly messages: Message[] = [];
  readonly calls: Call[] = [];
  /** The names of the commands registered in each server. */
  readonly commands = new Map<string, string[]>();
  private readonly interactions = new Map<string, Interaction>();
  private sequence = 0;
  private active = 0;
  private clients: Client[] = [];

  /** Two servers need different places, and IDs that never meet. */
  constructor(private readonly place = { guild: GUILD, channel: CHANNEL, firstId: 0 }) {
    this.sequence = place.firstId;
  }

  /** What the bot may do in the channel. */
  permissions =
    PermissionFlagsBits.ViewChannel |
    PermissionFlagsBits.SendMessages |
    PermissionFlagsBits.EmbedLinks;
  /** Refuse layout messages, as an older or stricter Discord might. */
  refuseLayout = false;
  /** Fail matching requests. Return a status to use, or undefined to carry on. */
  fail: (call: Call) => number | undefined = () => undefined;
  /** What a 429 says about when to come back, in seconds. */
  retryAfter = 0.01;
  /** How long each request takes to arrive, in milliseconds. */
  delay: (call: Pick<Call, "method" | "path">) => number = () => 0;
  /** How long Discord waits for a first reply. */
  patience = 3_000;

  /** Pass to discord.js as `rest.makeRequest`. */
  readonly makeRequest = async (url: string, init: { method?: string; body?: unknown }) => {
    this.active += 1;
    try {
      const body = typeof init.body === "string" ? (JSON.parse(init.body) as Call["body"]) : {};
      const path = decodeURIComponent(new URL(url).pathname).replace(/^\/api\/v\d+/, "");
      const call = { method: init.method ?? "GET", path, body };
      await new Promise((resolve) => setTimeout(resolve, this.delay(call)));
      return this.respond(call);
    } finally {
      this.active -= 1;
    }
  };

  /** Lets a fake service count as work in progress too. */
  async track<T>(work: Promise<T>): Promise<T> {
    this.active += 1;
    try {
      return await work;
    } finally {
      this.active -= 1;
    }
  }

  /** `alongside` keeps the bot that is already connected, as a rolling restart does. */
  connect(client: Client, { cached = true, alongside = false } = {}): void {
    this.clients = alongside ? [...this.clients, client] : [client];
    const { guild, channel } = this.place;
    client.rest.setToken("fake-token");
    if (!cached) return;
    const guilds = client.guilds as unknown as { _add(data: object): void };
    guilds._add({
      id: guild,
      name: "Test server",
      owner_id: "1",
      channels: [{ id: channel, type: 0, name: "physics-p1", guild_id: guild }],
      roles: [
        { id: guild, name: "@everyone", permissions: "0" },
        { id: HOST_ROLE, name: "Host", permissions: "0" },
      ],
    });
  }

  private respond(call: Call): Response {
    this.calls.push(call);
    try {
      const status = this.fail(call);
      if (status) throw new Rejected(status, status === 400 ? 50035 : 0, "Failed on purpose");
      const result = this.route(call);
      return result ? Response.json(result) : new Response(null, { status: 204 });
    } catch (error) {
      if (!(error instanceof Rejected)) throw error;
      const { status, code, message } = error;
      const headers = status === 429 ? { "retry-after": String(this.retryAfter) } : undefined;
      return Response.json({ code, message }, { status, headers });
    }
  }

  private route({ method, path, body }: Call): object | null {
    const callback = /^\/interactions\/(\d+)\/([^/]+)\/callback$/.exec(path);
    if (callback) return this.callback(this.interaction(callback[2]!), body);

    const webhook = /^\/webhooks\/\d+\/([^/]+)(\/messages\/@original)?$/.exec(path);
    if (webhook) {
      const interaction = this.interaction(webhook[1]!);
      if (!interaction.acknowledged) throw new Rejected(404, 10015, "Unknown Webhook");
      if (!webhook[2]) {
        const first = this.messages.find(({ id }) => id === interaction.original);
        // Discord puts a follow-up into a reply that is still "thinking", and
        // ignores the private flag. Whoever could see that reply sees this.
        if (first?.thinking) return asSentBack(this.edit(first, body));
        const next = this.create(interaction, body);
        next.followsUp = interaction.original;
        return asSentBack(next);
      }
      const original = this.find(interaction.original!);
      if (method === "DELETE") {
        this.messages.splice(this.messages.indexOf(original), 1);
        return null;
      }
      return asSentBack(this.edit(original, body));
    }

    const commands = /^\/applications\/\d+\/guilds\/(\d+)\/commands$/.exec(path);
    if (commands && method === "PUT") {
      const list = body as unknown as { name: string }[];
      this.commands.set(
        commands[1]!,
        list.map(({ name }) => name),
      );
      return list;
    }

    const channel = /^\/channels\/(\d+)\/messages(?:\/(\d+))?$/.exec(path);
    if (!channel) throw new Error(`The fake doesn't know ${method} ${path}`);
    if (channel[2]) return asSentBack(this.edit(this.find(channel[2]), body));
    const twin = body.enforce_nonce && this.messages.find(({ nonce }) => nonce === body.nonce);
    return asSentBack(twin || this.create(null, body));
  }

  private callback(interaction: Interaction, { type, data = {} }: Call["body"]): null {
    if (interaction.acknowledged) throw new Rejected(400, 40060, "Already acknowledged");
    if (Date.now() > interaction.deadline) throw new Rejected(404, 10062, "Unknown interaction");
    if (type === 5) {
      if ((data.flags ?? 0) & ~MessageFlags.Ephemeral) throw invalid("Only the private flag here");
      interaction.acknowledged = true;
      const message = this.blank(interaction, data.flags ?? 0);
      message.thinking = true;
      interaction.original = message.id;
      this.messages.push(message);
      return null;
    }
    if (type === 4) interaction.original = this.create(interaction, data).id;
    if (type === 6 || type === 7) interaction.original = interaction.source;
    if (type === 7) this.edit(this.find(interaction.source!), data);
    interaction.acknowledged = true;
    return null;
  }

  private blank(interaction: Interaction | null, flags: number): Message {
    return {
      id: this.nextId("5"),
      flags,
      content: "",
      embeds: [],
      components: [],
      onlyFor: interaction && flags & MessageFlags.Ephemeral ? interaction.user : null,
      thinking: false,
      replyTo: interaction?.source ?? null,
      command: interaction?.command ?? null,
      startedBy: interaction?.user ?? null,
      followsUp: null,
      author: APP,
    };
  }

  private create(interaction: Interaction | null, body: Body): Message {
    const message = this.edit(this.blank(interaction, body.flags ?? 0), body);
    message.nonce = body.nonce;
    this.messages.push(message);
    return message;
  }

  /** Changes a message only if the result is one Discord would accept. */
  private edit(message: Message, body: Body): Message {
    const layoutBit = (body.flags ?? 0) & MessageFlags.IsComponentsV2;
    if (layoutBit && this.refuseLayout) throw invalid("Layout messages are off");
    if (body.allowed_mentions?.parse?.length !== 0) throw invalid("This test allows no mentions");
    const next: Message = {
      ...message,
      thinking: false,
      flags: message.flags | layoutBit,
      content: body.content ?? message.content,
      embeds: body.embeds ?? message.embeds,
      components: body.components ?? message.components,
    };
    check(next);
    return Object.assign(message, next);
  }

  private interaction(token: string): Interaction {
    const found = this.interactions.get(token);
    if (!found) throw new Rejected(404, 10062, "Unknown interaction");
    return found;
  }

  private find(id: string): Message {
    const found = this.messages.find((message) => message.id === id);
    if (!found) throw new Rejected(404, 10008, "Unknown Message");
    return found;
  }

  private nextId(prefix: string): string {
    this.sequence += 1;
    return prefix + String(this.sequence).padStart(17, "0");
  }

  emit(
    user: { id: string; roles: string[]; permissions: bigint },
    type: InteractionType,
    data: object,
    about: { source?: Message; command?: string; guild?: boolean; expired?: boolean },
  ): void {
    const { guild, channel } = this.place;
    const id = this.nextId("9");
    const token = `token-${id}`;
    if (!about.expired) {
      this.interactions.set(token, {
        user: user.id,
        source: about.source?.id ?? null,
        command: about.command ?? null,
        acknowledged: false,
        original: null,
        deadline: Date.now() + this.patience,
      });
    }
    const inGuild = about.guild ?? true;
    const raw = {
      id,
      token,
      type,
      application_id: APP,
      version: 1,
      channel_id: channel,
      channel: { id: channel, type: 0, name: "physics-p1", guild_id: guild },
      app_permissions: String(this.permissions),
      locale: "en-GB",
      entitlements: [],
      authorizing_integration_owners: {},
      attachment_size_limit: 0,
      ...(inGuild
        ? {
            guild_id: guild,
            member: {
              user: person(user.id),
              roles: user.roles,
              permissions: String(user.permissions),
              joined_at: "2029-01-01T00:00:00.000Z",
              flags: 0,
            },
          }
        : { user: person(user.id), channel: { id: channel, type: 1 } }),
      ...(about.source ? { message: asSentBack(about.source) } : {}),
      data,
    };
    for (const client of this.clients) {
      const { actions } = client as unknown as {
        actions: { InteractionCreate: { handle(data: object): void } };
      };
      actions.InteractionCreate.handle(structuredClone(raw));
    }
  }

  /** Waits until neither the bot nor the service has anything left to do. */
  async idle(): Promise<void> {
    for (let quiet = 0; quiet < 25; quiet += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      if (this.active > 0) quiet = 0;
    }
  }

  /** Waits for something discord.js is holding back, such as after a 429. */
  async until(done: () => boolean, forMs = 10_000): Promise<void> {
    for (const end = Date.now() + forMs; !done(); ) {
      if (Date.now() > end) throw new Error("It never happened");
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await this.idle();
  }

  person(id: string, options: { roles?: string[]; permissions?: bigint } = {}): Person {
    return new Person(this, {
      id,
      roles: options.roles ?? [],
      permissions: options.permissions ?? 0n,
    });
  }
}

/** The words a person can read on a message, top to bottom. */
export function wordsOn(message: Message): string {
  const parts = [message.content];
  for (const component of flatten(message.components)) {
    if (component.type === ComponentType.TextDisplay) parts.push(component.content);
    if (component.type === ComponentType.MediaGallery) {
      parts.push(...component.items.map((item) => `[picture: ${item.description}]`));
    }
  }
  for (const embed of message.embeds) {
    parts.push(embed.author?.name ?? "", embed.description ?? "");
    if (embed.image) parts.push("[picture]");
    parts.push(embed.footer?.text ?? "");
  }
  return parts.filter(Boolean).join("\n");
}

const controlsOn = (message: Message) =>
  flatten(message.components).filter(
    (component) => "custom_id" in component || "url" in component,
  ) as unknown as Control[];

/** Where each button that opens a page goes. */
export const linksOn = (message: Message): string[] =>
  controlsOn(message).flatMap(({ url }) => url ?? []);

/** The buttons that tell the bot something, and can be pressed. */
export const pressableOn = (message: Message): string[] =>
  controlsOn(message)
    .filter((control) => control.type === ComponentType.Button && control.custom_id !== undefined)
    .flatMap(({ label = "", disabled }) => (disabled ? [] : label));

/** What the open menu offers. */
export const optionsOn = (message: Message): string[] =>
  controlsOn(message).flatMap(({ options = [] }) => options.map(({ label }) => label));

/** Button labels in order. A button that can't be pressed is in brackets. */
export const buttonsOn = (message: Message): string[] =>
  controlsOn(message)
    .filter(({ type }) => type === ComponentType.Button)
    .map(({ label = "", disabled }) => (disabled ? `(${label})` : label));

type CommandOptions = {
  guild?: boolean;
  expired?: boolean;
  /** What they typed, by option name. */
  values?: Record<string, number>;
};

export class Person {
  constructor(
    private readonly discord: FakeDiscord,
    private readonly user: { id: string; roles: string[]; permissions: bigint },
  ) {}

  get id(): string {
    return this.user.id;
  }

  /** Everything this person can see, oldest first. */
  sees(): Message[] {
    return this.discord.messages.filter(({ onlyFor }) => onlyFor === null || onlyFor === this.id);
  }

  latest(): Message {
    return this.sees().at(-1)!;
  }

  startCommand(name: string, { values = {}, ...options }: CommandOptions = {}): void {
    const data = {
      id: "1",
      name,
      type: ApplicationCommandType.ChatInput,
      options: Object.entries(values).map(([option, value]) => ({
        name: option,
        type: ApplicationCommandOptionType.Integer,
        value,
      })),
    };
    this.discord.emit(this.user, InteractionType.ApplicationCommand, data, {
      command: `/${name}`,
      ...options,
    });
  }

  async command(name: string, options: CommandOptions = {}): Promise<Message> {
    this.startCommand(name, options);
    await this.discord.idle();
    return this.latest();
  }

  async messageCommand(name: string, target: Message): Promise<Message> {
    const data = {
      id: "1",
      name,
      type: ApplicationCommandType.Message,
      target_id: target.id,
      resolved: { messages: { [target.id]: asSentBack(target) } },
    };
    this.discord.emit(this.user, InteractionType.ApplicationCommand, data, { command: name });
    await this.discord.idle();
    return this.latest();
  }

  /** Presses a button and doesn't wait for the answer. */
  tap(message: Message, label: string): void {
    const button = controlsOn(message).find((control) => control.label === label);
    if (!button) throw new Error(`No "${label}" button on: ${buttonsOn(message).join(", ")}`);
    if (button.disabled) throw new Error(`"${label}" can't be pressed`);
    if (button.custom_id === undefined) throw new Error(`"${label}" opens a page`);
    this.tapId(message, button.custom_id);
  }

  tapId(message: Message, customId: string): void {
    if (message.onlyFor && message.onlyFor !== this.id) throw new Error("They can't see that");
    const data = { custom_id: customId, component_type: ComponentType.Button };
    this.discord.emit(this.user, InteractionType.MessageComponent, data, { source: message });
  }

  /** Presses a button, waits, and returns the newest message they can see. */
  async press(message: Message, label: string): Promise<Message> {
    this.tap(message, label);
    await this.discord.idle();
    return this.latest();
  }

  async choose(message: Message, value: string): Promise<Message> {
    const menu = controlsOn(message).find(({ type }) => type === ComponentType.StringSelect);
    if (!menu || menu.disabled) throw new Error("No open menu");
    const data = {
      custom_id: menu.custom_id,
      component_type: ComponentType.StringSelect,
      values: [value],
    };
    this.discord.emit(this.user, InteractionType.MessageComponent, data, { source: message });
    await this.discord.idle();
    return this.latest();
  }
}
