/**
 * One description of a message, drawn as a layout message (Components V2) or as
 * an embed, and read back from a message Discord sends us. The bot keeps no
 * state of its own: a student's card carries everything needed to redraw it.
 */
import {
  ButtonStyle,
  ComponentType,
  MessageFlags,
  type APIActionRowComponent,
  type APIComponentInMessageActionRow,
  type APIEmbed,
  type APIMessageComponent,
  type APIMessageTopLevelComponent,
  type APISelectMenuOption,
} from "discord.js";
import type { MessageFormat } from "../config";
import { escapeMarkdown, small, unescapeMarkdown } from "./text";

/** Pressing one either tells the bot (`id`) or opens a page (`url`). */
export type Button = {
  label: string;
  primary?: boolean;
  danger?: boolean;
  disabled?: boolean;
} & ({ id: string; url?: undefined } | { url: string; id?: undefined });

export type Block =
  /** `text` is Discord markdown, already escaped. */
  | { type: "text"; text: string; role?: "label" | "foot" }
  | { type: "image"; url: string; alt: string }
  | { type: "rule" }
  | { type: "buttons"; buttons: Button[] }
  | {
      type: "menu";
      id: string;
      placeholder: string;
      options: { value: string; label: string }[];
      disabled?: boolean;
    };

export type View = {
  /** A line above the card, outside its box. */
  above?: string;
  blocks: Block[];
  accent?: number;
  /** A row under the card, outside its box. */
  below?: Button[];
  /** Kept to the person who pressed, even when the rest of the reply is public. */
  onlyForThem?: boolean;
};

export type Payload = {
  flags?: MessageFlags.IsComponentsV2;
  content?: string;
  embeds?: APIEmbed[];
  components: APIMessageTopLevelComponent[];
};

const LAYOUT_TEXT_MAX = 4_000;
const LAYOUT_COMPONENTS_MAX = 40;
const EMBED_DESCRIPTION_MAX = 4_096;
const EMBED_TEXT_MAX = 6_000;

const blockText = (block: Block & { type: "text" }) =>
  block.role ? small(block.text) : block.text;

function row(buttons: Button[]): APIActionRowComponent<APIComponentInMessageActionRow> {
  return {
    type: ComponentType.ActionRow,
    components: buttons.map(({ id, url, label, primary, danger, disabled = false }) => {
      const look = { type: ComponentType.Button, label, disabled } as const;
      if (url !== undefined) return { ...look, style: ButtonStyle.Link, url };
      const style = danger ? ButtonStyle.Danger : ButtonStyle.Secondary;
      return { ...look, style: primary ? ButtonStyle.Primary : style, custom_id: id };
    }),
  };
}

function control(
  block: Block & { type: "buttons" | "menu" },
): APIActionRowComponent<APIComponentInMessageActionRow> {
  if (block.type === "buttons") return row(block.buttons);
  return {
    type: ComponentType.ActionRow,
    components: [
      {
        type: ComponentType.StringSelect,
        custom_id: block.id,
        placeholder: block.placeholder,
        options: block.options,
        disabled: block.disabled ?? false,
      },
    ],
  };
}

function renderLayout(view: View): Payload {
  const components: APIMessageTopLevelComponent[] = [];
  if (view.above) components.push({ type: ComponentType.TextDisplay, content: view.above });
  components.push({
    type: ComponentType.Container,
    ...(view.accent === undefined ? {} : { accent_color: view.accent }),
    components: view.blocks.map((block) => {
      switch (block.type) {
        case "text":
          return { type: ComponentType.TextDisplay, content: blockText(block) };
        case "image":
          return {
            type: ComponentType.MediaGallery,
            items: [{ media: { url: block.url }, description: block.alt }],
          };
        case "rule":
          return { type: ComponentType.Separator };
        default:
          return control(block);
      }
    }),
  });
  if (view.below) components.push(row(view.below));
  return { flags: MessageFlags.IsComponentsV2, components };
}

/** An embed can't put a picture between lines, so it goes last. */
function renderEmbed(view: View): Payload {
  const text: string[] = [];
  const images: string[] = [];
  const components: APIMessageTopLevelComponent[] = [];
  const embed: APIEmbed = { color: view.accent };
  for (const block of view.blocks) {
    if (block.type === "text") {
      if (block.role === "label") embed.author = { name: unescapeMarkdown(block.text) };
      else if (block.role === "foot") embed.footer = { text: unescapeMarkdown(block.text) };
      else text.push(block.text);
    } else if (block.type === "image") {
      images.push(block.url);
      // Discord doesn't say that alt text sent on an embed is kept, so show it.
      if (block.alt) text.push(small(`Picture below: ${escapeMarkdown(block.alt)}`));
    } else if (block.type !== "rule") {
      components.push(control(block));
    }
  }
  embed.description = text.join("\n\n");
  if (images[0]) embed.image = { url: images[0] };
  if (view.below) components.push(row(view.below));
  return {
    content: view.above ?? "",
    embeds: [embed, ...images.slice(1).map((url) => ({ color: view.accent, image: { url } }))],
    components,
  };
}

export const render = (view: View, format: MessageFormat): Payload =>
  format === "layout" ? renderLayout(view) : renderEmbed(view);

/** Whether Discord's size limits allow this as one message. */
export function fits(view: View, format: MessageFormat): boolean {
  if (format === "embed") {
    const [embed] = renderEmbed(view).embeds!;
    const description = embed!.description!.length;
    const total =
      description + (embed!.author?.name.length ?? 0) + (embed!.footer?.text.length ?? 0);
    return description <= EMBED_DESCRIPTION_MAX && total <= EMBED_TEXT_MAX;
  }
  let characters = view.above?.length ?? 0;
  let components = 1 + (view.above ? 1 : 0) + (view.below ? 1 + view.below.length : 0);
  for (const block of view.blocks) {
    components += 1;
    if (block.type === "text") characters += blockText(block).length;
    else if (block.type === "buttons") components += block.buttons.length;
    else if (block.type === "menu") components += 1;
  }
  return characters <= LAYOUT_TEXT_MAX && components <= LAYOUT_COMPONENTS_MAX;
}

type Jsonable<T> = T | { toJSON(): unknown };
/** The parts of a message we read, from discord.js or straight from the API. */
export type MessageLike = {
  flags?: number | { bitfield: number } | null;
  content?: string | null;
  embeds?: readonly Jsonable<APIEmbed>[];
  components?: readonly Jsonable<APIMessageComponent>[];
};

const json = <T>(value: Jsonable<T>): T =>
  typeof (value as { toJSON?: unknown }).toJSON === "function"
    ? ((value as { toJSON(): unknown }).toJSON() as T)
    : (value as T);

export function hasFlag(message: MessageLike, flag: MessageFlags): boolean {
  const flags = message.flags ?? 0;
  return ((typeof flags === "number" ? flags : flags.bitfield) & flag) !== 0;
}

export const formatOf = (message: MessageLike): MessageFormat =>
  hasFlag(message, MessageFlags.IsComponentsV2) ? "layout" : "embed";

function readButtons(components: APIComponentInMessageActionRow[]): Button[] {
  return components.flatMap((component): Button[] => {
    if (component.type !== ComponentType.Button || component.style === ButtonStyle.Premium) {
      return [];
    }
    const { label = "", disabled = false } = component;
    if (component.style === ButtonStyle.Link) return [{ url: component.url, label, disabled }];
    return [
      {
        id: component.custom_id,
        label,
        primary: component.style === ButtonStyle.Primary,
        danger: component.style === ButtonStyle.Danger,
        disabled,
      },
    ];
  });
}

function readComponent(component: APIMessageComponent): Block[] {
  switch (component.type) {
    case ComponentType.TextDisplay:
      return [{ type: "text", text: component.content }];
    case ComponentType.MediaGallery:
      return component.items.map((item) => ({
        type: "image",
        url: item.media.url,
        alt: item.description ?? "",
      }));
    case ComponentType.Separator:
      return [{ type: "rule" }];
    case ComponentType.ActionRow: {
      const [first] = component.components;
      if (first?.type !== ComponentType.StringSelect) {
        return [{ type: "buttons", buttons: readButtons(component.components) }];
      }
      return [
        {
          type: "menu",
          id: first.custom_id,
          placeholder: first.placeholder ?? "",
          options: first.options.map(({ value, label }: APISelectMenuOption) => ({ value, label })),
          disabled: first.disabled ?? false,
        },
      ];
    }
    default:
      return [];
  }
}

export function readView(message: MessageLike): View {
  const components = (message.components ?? []).map(json);
  const view: View = { blocks: [] };
  if (formatOf(message) === "layout") {
    for (const component of components) {
      if (component.type === ComponentType.Container) {
        view.accent = component.accent_color ?? undefined;
        view.blocks = component.components.flatMap(readComponent);
      } else if (component.type === ComponentType.TextDisplay) {
        view.above = component.content;
      } else if (component.type === ComponentType.ActionRow) {
        view.below = readButtons(component.components);
      }
    }
    return view;
  }

  const embeds = (message.embeds ?? []).map(json);
  const [main] = embeds;
  if (message.content) view.above = message.content;
  view.accent = main?.color;
  if (main?.author) {
    view.blocks.push({ type: "text", role: "label", text: escapeMarkdown(main.author.name) });
  }
  if (main?.description) view.blocks.push({ type: "text", text: main.description });
  for (const { image } of embeds) {
    // Its words are already in the description.
    if (image) view.blocks.push({ type: "image", url: image.url, alt: "" });
  }
  view.blocks.push(...components.flatMap(readComponent));
  if (main?.footer) {
    view.blocks.push({ type: "text", role: "foot", text: escapeMarkdown(main.footer.text) });
  }
  return view;
}

const lock = (buttons: Button[]) => buttons.map((button) => ({ ...button, disabled: true }));

/** The same message with nothing left to press, while we wait. */
export function locked(view: View): View {
  return {
    ...view,
    blocks: view.blocks.map((block) => {
      if (block.type === "buttons") return { ...block, buttons: lock(block.buttons) };
      if (block.type === "menu") return { ...block, disabled: true };
      return block;
    }),
    ...(view.below ? { below: lock(view.below) } : {}),
  };
}
