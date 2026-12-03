#!/bin/sh
# One-time setup on the DGX: a small venv that reuses the shared PyTorch install and adds RF-DETR.
#   TORCH_ENV=/path/to/the/shared/torch/venv sh setup.sh
set -e
: "${TORCH_ENV:?set TORCH_ENV to the shared torch venv (see the /data/shared README)}"
"$TORCH_ENV/bin/python" -m venv "$HOME/fsp-gym"
SP=$("$HOME/fsp-gym/bin/python" -c 'import site; print(site.getsitepackages()[0])')
"$TORCH_ENV/bin/python" -c 'import site; print(site.getsitepackages()[0])' > "$SP/shared-torch.pth"
"$HOME/fsp-gym/bin/pip" install -q "rfdetr[train,loggers]"
"$HOME/fsp-gym/bin/python" -c "import torch, rfdetr; print('torch', torch.__version__, '| cuda', torch.cuda.is_available(), '| rfdetr ok')"
echo "Ready: source ~/fsp-gym/bin/activate"
