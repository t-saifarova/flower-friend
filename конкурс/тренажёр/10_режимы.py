# Задача 10. Кнопка переключает режимы по кругу: 0 — выключен, 1 — мигает, 2 — горит.
# Печатать номер режима при переключении.
# ---------------- решение ----------------
import time
from machine import Pin

led = Pin(0, Pin.OUT)
btn = Pin(2, Pin.IN)

mode = 0
prev = 0
last = time.ticks_ms()
blink_on = False
while True:
    cur = btn.value()
    if cur == 1 and prev == 0:
        mode = (mode + 1) % 3
        print("режим", mode)
        time.sleep_ms(200)
    prev = cur

    if mode == 0:
        led.off()
    elif mode == 1:
        if time.ticks_diff(time.ticks_ms(), last) >= 300:
            blink_on = not blink_on
            led.value(1 if blink_on else 0)
            last = time.ticks_ms()
    else:
        led.on()
    time.sleep_ms(5)
