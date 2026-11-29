import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor, type JSONContent, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import Link from "@tiptap/extension-link";
import Image from "@tiptap/extension-image";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyle, Color, FontSize, FontFamily } from "@tiptap/extension-text-style";
import Highlight from "@tiptap/extension-highlight";
import { Table } from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableHeader from "@tiptap/extension-table-header";
import TableCell from "@tiptap/extension-table-cell";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { apiUrl } from "./api";
import { toast } from "./notice";
import {
  faAlignCenter, faAlignLeft, faAlignRight, faAlignJustify, faBold, faHeading,
  faHighlighter, faImage, faItalic, faListOl, faListUl,
  faPaperclip, faRedo, faStrikethrough, faTable, faUnderline, faCode,
  faUndo,
} from "@fortawesome/free-solid-svg-icons";

export interface UploadedEditorialMedia {
  id: string;
  url: string;
  originalName: string;
  contentType: string;
}
export type UploadEditorialMedia = (file: File) => Promise<UploadedEditorialMedia>;

const ApiLink = Link.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      href: {
        default: null,
        renderHTML: (attributes) => ({
          href: typeof attributes.href === "string" && attributes.href.startsWith("/api/content/media/")
            ? apiUrl(attributes.href)
            : attributes.href,
        }),
      },
    };
  },
}).configure({ openOnClick: false, autolink: false, linkOnPaste: true });

const ApiImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      src: {
        default: null,
        renderHTML: (attributes) => ({
          src: typeof attributes.src === "string" && attributes.src.startsWith("/api/content/media/")
            ? apiUrl(attributes.src)
            : attributes.src,
          crossorigin: "use-credentials",
        }),
      },
    };
  },
}).configure({ allowBase64: false, HTMLAttributes: { loading: "lazy" } });

const extensions = [
  StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
  Underline,
  ApiLink,
  ApiImage,
  TextAlign.configure({ types: ["heading", "paragraph"] }),
  TextStyle,
  Color,
  FontSize,
  FontFamily,
  Highlight.configure({ multicolor: true }),
  Table.configure({ resizable: true }),
  TableRow,
  TableHeader,
  TableCell,
];

function ToolbarButton({
  editor,
  label,
  icon,
  active,
  onClick,
}: {
  editor: Editor;
  label: string;
  icon: any;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" title={label} aria-label={label}
      className={`rich-toolbar-button ${active ? "is-active" : ""}`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}>
      <FontAwesomeIcon icon={icon} />
    </button>
  );
}

export function RichTextEditor({
  value,
  onChange,
  onUploadMedia,
  placeholder = "เริ่มพิมพ์เนื้อหาที่นี่...",
}: {
  value: JSONContent;
  onChange: (next: JSONContent) => void;
  onUploadMedia: UploadEditorialMedia;
  placeholder?: string;
}) {
  const imageInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [htmlMode, setHtmlMode] = useState(false);
  const [htmlSource, setHtmlSource] = useState("");
  const editor = useEditor({
    extensions,
    content: value,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: "rich-editor-content",
        spellcheck: "true",
        "aria-label": "พื้นที่แก้ไขเนื้อหา",
      },
    },
    onUpdate: ({ editor: instance }) => onChange(instance.getJSON()),
  });

  useEffect(() => {
    if (editor && value && JSON.stringify(editor.getJSON()) !== JSON.stringify(value)) {
      editor.commands.setContent(value);
    }
  }, [editor, value]);

  const upload = async (file: File, isImage: boolean) => {
    if (!editor) return;
    const allowedImages = ["image/jpeg", "image/png", "image/webp"];
    const allowedFiles = [
      "application/pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "text/plain",
    ];
    if ((isImage && !allowedImages.includes(file.type)) || (!isImage && !allowedFiles.includes(file.type))) {
      throw new Error("ชนิดไฟล์นี้ยังไม่รองรับ กรุณาเลือก JPG, PNG, WebP, PDF, DOCX, XLSX, PPTX หรือ TXT");
    }
    if (!file.size || file.size > 10 * 1024 * 1024) throw new Error("ไฟล์ต้องมีขนาดไม่เกิน 10 MB");
    const media = await onUploadMedia(file);
    if (isImage) {
      editor.chain().focus().setImage({ src: media.url, alt: media.originalName }).run();
    } else {
      editor.chain().focus().insertContent({
        type: "text",
        text: media.originalName,
        marks: [{ type: "link", attrs: { href: media.url, target: "_blank", rel: "noopener noreferrer" } }],
      }).run();
    }
    toast.success("แนบไฟล์ " + media.originalName + " แล้ว");
  };

  if (!editor) return <div className="rich-editor-loading">กำลังเตรียมเครื่องมือแก้ไข...</div>;

  return (
    <div className="rich-editor">
      <div className="rich-toolbar" role="toolbar" aria-label="เครื่องมือจัดรูปแบบ">
        <select className="rich-heading-select" aria-label="ระดับหัวข้อ" value={
          editor.isActive("heading", { level: 1 }) ? "1" :
          editor.isActive("heading", { level: 2 }) ? "2" :
          editor.isActive("heading", { level: 3 }) ? "3" : "p"
        } onChange={(event) => {
          const value = event.target.value;
          if (value === "p") editor.chain().focus().setParagraph().run();
          else editor.chain().focus().toggleHeading({ level: Number(value) as 1 | 2 | 3 }).run();
        }}>
          <option value="p">เนื้อหาปกติ</option><option value="1">หัวข้อ 1</option><option value="2">หัวข้อ 2</option><option value="3">หัวข้อ 3</option>
        </select>
        <select className="rich-heading-select rich-font-size-select" aria-label="ขนาดตัวอักษร" defaultValue="16px" onChange={(event) => editor.chain().focus().setFontSize(event.target.value).run()}>
          <option value="12px">12</option><option value="14px">14</option><option value="16px">16</option><option value="18px">18</option><option value="20px">20</option><option value="24px">24</option><option value="28px">28</option><option value="32px">32</option><option value="36px">36</option>
        </select>
        <select className="rich-heading-select rich-font-family-select" aria-label="แบบอักษร" defaultValue="TH Sarabun PSK" onChange={(event) => editor.chain().focus().setFontFamily(event.target.value).run()}>
          <option value="TH Sarabun PSK">TH Sarabun</option><option value="Arial">Arial</option><option value="Tahoma">Tahoma</option><option value="Georgia">Georgia</option><option value="Verdana">Verdana</option>
        </select>
        <span className="rich-toolbar-separator"/>
        <ToolbarButton editor={editor} label="ตัวหนา" icon={faBold} active={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()}/>
        <ToolbarButton editor={editor} label="ตัวเอียง" icon={faItalic} active={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()}/>
        <ToolbarButton editor={editor} label="ขีดเส้นใต้" icon={faUnderline} active={editor.isActive("underline")} onClick={() => editor.chain().focus().toggleUnderline().run()}/>
        <ToolbarButton editor={editor} label="ขีดฆ่า" icon={faStrikethrough} active={editor.isActive("strike")} onClick={() => editor.chain().focus().toggleStrike().run()}/>
        <label className="rich-color-control" title="สีตัวอักษร"><FontAwesomeIcon icon={faHeading}/><input type="color" defaultValue="#243f4d" onChange={(event) => editor.chain().focus().setColor(event.target.value).run()} /></label>
        <ToolbarButton editor={editor} label="ไฮไลต์" icon={faHighlighter} active={editor.isActive("highlight")} onClick={() => editor.chain().focus().toggleHighlight({ color: "#fff0a8" }).run()}/>
        <span className="rich-toolbar-separator"/>
        <ToolbarButton editor={editor} label="ชิดซ้าย" icon={faAlignLeft} active={editor.isActive({ textAlign: "left" })} onClick={() => editor.chain().focus().setTextAlign("left").run()}/>
        <ToolbarButton editor={editor} label="กึ่งกลาง" icon={faAlignCenter} active={editor.isActive({ textAlign: "center" })} onClick={() => editor.chain().focus().setTextAlign("center").run()}/>
        <ToolbarButton editor={editor} label="ชิดขวา" icon={faAlignRight} active={editor.isActive({ textAlign: "right" })} onClick={() => editor.chain().focus().setTextAlign("right").run()}/>
        <ToolbarButton editor={editor} label="จัดเต็มบรรทัด" icon={faAlignJustify} active={editor.isActive({ textAlign: "justify" })} onClick={() => editor.chain().focus().setTextAlign("justify").run()}/>
        <span className="rich-toolbar-separator"/>
        <ToolbarButton editor={editor} label="รายการจุด" icon={faListUl} active={editor.isActive("bulletList")} onClick={() => editor.chain().focus().toggleBulletList().run()}/>
        <ToolbarButton editor={editor} label="รายการลำดับ" icon={faListOl} active={editor.isActive("orderedList")} onClick={() => editor.chain().focus().toggleOrderedList().run()}/>
        <ToolbarButton editor={editor} label="เพิ่มตาราง" icon={faTable} onClick={() => editor.chain().focus().insertTable({ rows: 2, cols: 3, withHeaderRow: true }).run()}/>
        <span className="rich-toolbar-separator"/>
        <ToolbarButton editor={editor} label="เพิ่มรูปภาพ" icon={faImage} onClick={() => imageInput.current?.click()}/>
        <ToolbarButton editor={editor} label="แนบไฟล์" icon={faPaperclip} onClick={() => fileInput.current?.click()}/>
        <ToolbarButton editor={editor} label="แก้ไข HTML source" icon={faCode} active={htmlMode} onClick={() => {
          if (!htmlMode) setHtmlSource(editor.getHTML());
          setHtmlMode((current) => !current);
        }}/>
        <span className="rich-toolbar-spacer"/>
        <ToolbarButton editor={editor} label="ย้อนกลับ" icon={faUndo} onClick={() => editor.chain().focus().undo().run()}/>
        <ToolbarButton editor={editor} label="ทำซ้ำ" icon={faRedo} onClick={() => editor.chain().focus().redo().run()}/>
      </div>
      <input ref={imageInput} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => {
        const file = event.target.files?.[0]; if (file) void upload(file, true).catch((error) => toast.error(error instanceof Error ? error.message : "แนบรูปภาพไม่สำเร็จ")); event.target.value = "";
      }}/>
      <input ref={fileInput} hidden type="file" accept="application/pdf,.docx,.xlsx,.pptx,.txt" onChange={(event) => {
        const file = event.target.files?.[0]; if (file) void upload(file, false).catch((error) => toast.error(error instanceof Error ? error.message : "แนบไฟล์ไม่สำเร็จ")); event.target.value = "";
      }}/>
      {htmlMode && <div className="rich-html-source">
        <div className="rich-html-source-heading"><strong>HTML source</strong><small>วางหรือแก้ไข HTML ได้ ระบบจะนำเข้าเฉพาะแท็กและรูปแบบที่รองรับ และตัด script / style / embed ที่ไม่อนุญาตออก</small></div>
        <textarea value={htmlSource} onChange={(event) => setHtmlSource(event.target.value)} spellCheck={false} aria-label="HTML source"/>
        <div className="rich-html-source-actions">
          <button type="button" className="button button-outline button-small" onClick={() => { setHtmlSource(editor.getHTML()); }}>โหลดจากเนื้อหาปัจจุบัน</button>
          <button type="button" className="button button-primary button-small" onClick={() => {
            editor.commands.setContent(htmlSource);
            setHtmlMode(false);
            toast.info("นำเข้า HTML แล้ว กรุณาตรวจสอบรูปแบบก่อนบันทึก");
          }}>ใช้ HTML นี้</button>
        </div>
      </div>}
      {!htmlMode && <EditorContent editor={editor} />}
      <div className="rich-editor-footer">จัดรูปแบบเหมือนโปรแกรมเอกสาร หรือวาง HTML source ได้ · ระบบตรวจแท็กและรูปแบบก่อนเผยแพร่</div>
    </div>
  );
}

export function RichTextViewer({ content }: { content: JSONContent | null | undefined }) {
  const editor = useEditor({
    extensions,
    content: content ?? { type: "doc", content: [{ type: "paragraph" }] },
    editable: false,
    immediatelyRender: false,
    editorProps: { attributes: { class: "rich-viewer-content" } },
  });
  useEffect(() => {
    if (editor && content && JSON.stringify(editor.getJSON()) !== JSON.stringify(content)) {
      editor.commands.setContent(content);
    }
  }, [editor, content]);
  return <div className="rich-viewer">{editor ? <EditorContent editor={editor}/> : null}</div>;
}
