#include <avr/io.h>

int main(void) {
    DDRD &= ~_BV(DDD2);
    DDRB |= _BV(DDB0) | _BV(DDB1);
    ADMUX = _BV(REFS0) | _BV(ADLAR);  // ADC0, AVcc, high eight bits in ADCH
    ADCSRA = _BV(ADEN) | _BV(ADPS2) | _BV(ADPS1) | _BV(ADPS0);
    UBRR0 = 103;  // 9600 baud at 16 MHz
    UCSR0B = _BV(TXEN0);
    UCSR0C = _BV(UCSZ01) | _BV(UCSZ00);

    for (;;) {
        ADCSRA |= _BV(ADSC);
        while (ADCSRA & _BV(ADSC)) {}
        uint8_t sample = ADCH;
        PORTB = ((PIND & _BV(PIND2)) ? _BV(PORTB0) : 0)
              | ((sample >= 128) ? _BV(PORTB1) : 0);
        if (UCSR0A & _BV(UDRE0)) {
            UDR0 = sample;
        }
    }
}
