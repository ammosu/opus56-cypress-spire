# 整段頻譜能量分布與動態
import sys, numpy as np
X = np.fromfile(sys.argv[1], '<i2').reshape(-1, 2) / 32768; x = X.mean(1); sr = 44100
S = np.abs(np.fft.rfft(x * np.hanning(len(x)))) ** 2; f = np.fft.rfftfreq(len(x), 1 / sr); bands = [(20, 80), (80, 250), (250, 800), (800, 2500), (2500, 7000), (7000, 20000)]; T = S.sum()
print('能量占比', '  '.join(f'{a}-{b}Hz {S[(f >= a) & (f < b)].sum() / T * 100:.0f}%' for a, b in bands))
n = sr // 10; r = np.sqrt((x[:len(x) // n * n].reshape(-1, n) ** 2).mean(1)) + 1e-9; d = 20 * np.log10(r); print(f'RMS {20 * np.log10(np.sqrt((x ** 2).mean())):.1f} dBFS  短時 10%/50%/95% {np.percentile(d, 10):.1f}/{np.percentile(d, 50):.1f}/{np.percentile(d, 95):.1f} dB  削波樣本 {(np.abs(X) > 0.985).any(1).sum()}')
P = S / T; pk = np.argsort(P)[-1]; w = 6; k = np.convolve(P, np.ones(2 * w + 1), 'same'); print(f'最突出的窄頻 {f[k.argmax()]:.0f} Hz 占 {k.max() * 100:.1f}%（>8% 表示有單音嫌疑）')
