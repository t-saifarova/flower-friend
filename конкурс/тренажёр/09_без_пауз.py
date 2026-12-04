# Задача 09. Светодиод 1 мигает каждые 0,5 с, а светодиод 2 горит, пока нажата кнопка.
# Кнопка должна реагировать СРАЗУ, а не после паузы мигания → нельзя sleep(0.5).
# ---------------- решение ----------------
import time
from machine import Pin

led1 = Pin(0, Pin.OUT)
led2 = Pin(1, Pin.OUT)
btn = Pin(2, Pin.IN)

last = time.ticks_ms()
on = False
while True:
    now = time.ticks_ms()
    if time.ticks_diff(now, last) >= 500:   # прошло 0,5 с
        on = not on
        led1.value(1 if on else 0)
        last = now
    led2.value(btn.value())
    time.sleep_ms(5)
