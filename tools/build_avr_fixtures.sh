#!/bin/sh
set -eu
cd "$(dirname "$0")/../fixtures/avr"
for fixture in blink io; do
  avr-gcc -mmcu=atmega328p -DF_CPU=16000000UL -Os -Wall -Wextra \
    "$fixture.c" -o "$fixture.elf"
  avr-objcopy -O ihex -j .text -j .data "$fixture.elf" "$fixture.hex"
done
