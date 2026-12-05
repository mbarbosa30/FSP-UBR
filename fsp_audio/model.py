"""A compact CRNN for sound event detection + direction of arrival (SELD), sized for a Jetson-class edge device.

Input (B, 10, T, 64): 4 log-mel + 6 GCC-PHAT maps. Three convolution blocks pool time by 8 (12.5 ms -> 100 ms) and
frequency by 16, a one-directional GRU keeps it streamable (no look-ahead), and the head outputs ACCDOA: for each class a
2-D vector whose length is the activity and whose angle is the azimuth (Shimada et al., ICASSP 2021,
https://arxiv.org/abs/2010.15306). Azimuth only: a flat 4-microphone array cannot tell above from below.
"""
import torch
import torch.nn as nn


def block(ci, co, n, pool):
    layers = []
    for k in range(n):
        layers += [nn.Conv2d(ci if k == 0 else co, co, 3, padding=1, bias=False), nn.BatchNorm2d(co), nn.ReLU(inplace=True)]
    return nn.Sequential(*layers, nn.AvgPool2d(pool))


class SELDNet(nn.Module):
    def __init__(self, n_in=10, n_classes=9, ch=(32, 64, 64), hidden=96):
        super().__init__()
        self.n_classes = n_classes
        self.conv = nn.Sequential(block(n_in, ch[0], 2, (2, 4)), block(ch[0], ch[1], 2, (2, 2)), block(ch[1], ch[2], 1, (2, 2)))
        self.gru = nn.GRU(ch[2] * 4, hidden, batch_first=True)
        self.head = nn.Sequential(nn.Linear(hidden, hidden), nn.ReLU(inplace=True), nn.Linear(hidden, n_classes * 2))

    def forward(self, x):                       # x (B, 10, T, 64)
        h = self.conv(x)                         # (B, C, T/8, 4)
        B, C, T, F = h.shape
        h = h.permute(0, 2, 1, 3).reshape(B, T, C * F)
        h, _ = self.gru(h)
        return torch.tanh(self.head(h)).view(B, T, self.n_classes, 2)


def count_params(m):
    return int(sum(p.numel() for p in m.parameters()))


def count_macs(m, x):
    """Multiply-accumulates of one forward pass (conv, linear, GRU), counted with hooks. BN, ReLU, pooling are left out."""
    tot = [0]
    def conv(mod, i, o):
        tot[0] += o.numel() // o.shape[0] * (mod.in_channels // mod.groups) * mod.kernel_size[0] * mod.kernel_size[1]
    def lin(mod, i, o):
        tot[0] += o.numel() // o.shape[0] * mod.in_features
    def gru(mod, i, o):
        T = i[0].shape[1]; tot[0] += T * 3 * (mod.input_size * mod.hidden_size + mod.hidden_size * mod.hidden_size)
    hs = []
    for mod in m.modules():
        if isinstance(mod, nn.Conv2d): hs.append(mod.register_forward_hook(conv))
        elif isinstance(mod, nn.Linear): hs.append(mod.register_forward_hook(lin))
        elif isinstance(mod, nn.GRU): hs.append(mod.register_forward_hook(gru))
    with torch.no_grad():
        m.eval(); m(x[:1])
    for h in hs: h.remove()
    return int(tot[0])
