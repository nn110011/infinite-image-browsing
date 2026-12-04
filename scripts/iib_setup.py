from scripts.iib.api import infinite_image_browsing_api, send_img_path
from modules import script_callbacks, infotext_utils as send
from scripts.iib.tool import locale
from scripts.iib.tool import read_sd_webui_gen_info_from_image, replace_prompt_with_template, set_random_seed
from PIL import Image
from scripts.iib.logger import logger

import time
from fastapi import FastAPI
import gradio as gr
from modules.shared import cmd_opts

"""
api函数声明和启动分离方便另外一边被外部调用
"""


def setup_regenerate_components():
    """
    Hidden components used by the "Regenerate" action (driven by javascript/index.js):
    - snapshot: keeps the txt2img fields that a paste can change, so they can be put back afterwards
    - paste: pastes an infotext into txt2img without switching tabs
    - restore: puts the snapshot back
    Each step writes a new value to iib_hidden_regen_seq so the page can tell when it has finished.
    """
    fields = (send.paste_fields.get("txt2img") or {}).get("fields")
    override_settings = (send.paste_fields.get("txt2img") or {}).get("override_settings_component")
    if not fields or not hasattr(send, "connect_paste"):
        return

    comps = []
    for comp, _ in fields:
        # containers (Group/Accordion) carry no value; index-typed choices do not round-trip
        if not isinstance(comp, gr.components.Component) or getattr(comp, "type", None) == "index":
            continue
        if comp is override_settings or any(c is comp for c in comps):
            continue
        comps.append(comp)
    if override_settings is not None:
        comps.append(override_settings)

    snapshot_state = gr.State(None)
    seq = gr.Textbox(elem_id="iib_hidden_regen_seq")
    regen_info = gr.Textbox(elem_id="iib_hidden_regen_info")
    snapshot_btn = gr.Button("snapshot", elem_id="iib_hidden_regen_snapshot")
    paste_btn = gr.Button("paste", elem_id="iib_hidden_regen_paste")
    restore_btn = gr.Button("restore", elem_id="iib_hidden_regen_restore")

    def stamp(step):
        return f"{step}:{time.time()}"

    def snapshot(*values):
        return list(values), stamp("snapshot")

    snapshot_btn.click(
        snapshot, inputs=comps, outputs=[snapshot_state, seq], show_progress=False
    )

    def restore(values):
        if values is None:
            return [gr.skip() for _ in comps] + [stamp("restore")]
        res = list(values)
        if override_settings is not None:
            v = res[-1] or []
            res[-1] = gr.update(value=v, choices=v, visible=bool(v))
        return res + [stamp("restore")]

    restore_btn.click(
        restore, inputs=[snapshot_state], outputs=comps + [seq], show_progress=False
    )

    send.connect_paste(paste_btn, fields, regen_info, override_settings, "txt2img")


def on_ui_tabs():
    
    with gr.Blocks(analytics_enabled=False) as view:
        with gr.Row():
            with gr.Column():
                gr.HTML("", elem_id="iib_top")
                gr.HTML("error", elem_id="infinite_image_browsing_container_wrapper")
                # 以下是使用2个组件模拟粘贴过程
                img = gr.Image(
                    type="pil",
                    elem_id="iib_hidden_img",
                )

                def on_img_change():
                    send_img_path["value"] = ""  # 真正收到图片改变才允许放行
                
                img.change(on_img_change)

                img_update_trigger = gr.Button(
                    "button", elem_id="iib_hidden_img_update_trigger"
                )

                # 修改文本和图像，等待修改完成后前端触发粘贴按钮
                # 有时在触发后收不到回调，可能是在解析params。txt时除了问题删除掉就行了
                def img_update_func():
                    try:
                        path = send_img_path.get("value")
                        # logger.info("img_update_func %s", path)
                        img = Image.open(path)
                        info = read_sd_webui_gen_info_from_image(img, path)
                        if send_img_path.get("use_template"):
                            info = replace_prompt_with_template(info) or info
                            # a template is sent to generate new images, so the seed is random
                            info = set_random_seed(info)
                        return img, info
                    except Exception as e:
                        logger.error("img_update_func err %s",e)

                img_file_info = gr.Textbox(elem_id="iib_hidden_img_file_info")
                img_update_trigger.click(img_update_func, outputs=[img, img_file_info])
                for tab in ["txt2img", "img2img", "inpaint", "extras"]:
                    if hasattr(send, 'register_paste_params_button'):
                        btn = gr.Button(f"Send to {tab}", elem_id=f"iib_hidden_tab_{tab}")
                        # 注册粘贴
                        send.register_paste_params_button(
                            send.ParamBinding(
                                paste_button=btn,
                                tabname=tab,
                                source_image_component=img,
                                source_text_component=img_file_info,
                            )
                        )
                setup_regenerate_components()

        return (
            (
                view,
                "无边图像浏览" if locale == "zh" else "Infinite image browsing",
                "infinite-image-browsing",
            ),
        )

def on_app_started(_: gr.Blocks, app: FastAPI) -> None:
    # 第一个参数是SD-WebUI传进来的gr.Blocks，但是不需要使用
    DEFAULT_BASE = "/infinite_image_browsing"
    fe_public_path = None
    subpath = vars(cmd_opts).get("subpath")

    if subpath:
        base = "/" + subpath + "/" + DEFAULT_BASE
        fe_public_path = base.replace('//', '/')
    infinite_image_browsing_api(app, fe_public_path = fe_public_path)


script_callbacks.on_ui_tabs(on_ui_tabs)
script_callbacks.on_app_started(on_app_started)
