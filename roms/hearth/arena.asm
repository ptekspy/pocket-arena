; Pocket Arena client for the Hearth.
;
; Each frame: send pad 1 as the input byte, apply every complete packet
; waiting in the link port to the self block and the entity table, then
; rebuild the sprite table so the screen shows the 160x120 window of the
; arena centred on the player, with health and score along the top.
;
; RAM layout (see docs/arena-protocol.md):
;   $0100  self block   x.lo x.hi y.lo y.hi hp score.lo score.hi aux
;   $1000  entity table 64 records of 8 bytes: kind id x.lo x.hi y.lo y.hi aux 0

.equ PATTERNS, $4000
.equ TILEMAP,  $4800
.equ SPRITES,  $4C00
.equ PALETTE,  $4E00
.equ PAD1,     $4F00
.equ VCTL,     $4F02
.equ BGCOL,    $4F03
.equ SCRX,     $4F04
.equ SCRY,     $4F05
.equ LDAT,     $4F0C
.equ LCNT,     $4F0E

.equ SELF,  $0100
.equ PEND,  $0110           ; opcode of a packet still waiting for its payload
.equ TABLE, $1000
.equ SLOTS, 64

.equ PKT_SELF,  $01
.equ PKT_SMOV,  $02
.equ PKT_SSTAT, $03
.equ PKT_SET,   $10
.equ PKT_MOV,   $11
.equ PKT_AUX,   $12
.equ PKT_DEL,   $13
.equ PKT_CLR,   $14

.equ KIND_PLAYER, 1
.equ KIND_PICKUP, 2

.equ PAT_FLOOR,  1
.equ PAT_OTHER,  2          ; +1 when stunned
.equ PAT_HEAL,   4          ; +1 for a gem
.equ PAT_SHOT,   6
.equ PAT_SELF_V, 7
.equ PAT_SELF_H, 8
.equ PAT_PIP,    9
.equ PAT_DIGIT,  10
.equ GLYPHS,     19

.equ ENABLE, $80
.equ FLIP_X, $01
.equ FLIP_Y, $02

.org $5000
        br start
        br irq
irq:    rti

start:
        move w1, #palette
        move w2, #PALETTE
        move w3, #32
.pal:   ldb w0, [w1]+
        stb w0, [w2]+
        loop w3, .pal

        move w1, #glyphs        ; pattern 0 stays blank
        move w2, #PATTERNS+32
        move w7, #GLYPHS
.glyph: jsr expand
        add w1, #1
        loop w7, .glyph

        move w2, #TILEMAP
        move w3, #1024
        move w0, #PAT_FLOOR
.map:   stb w0, [w2]+
        loop w3, .map

        jsr clear_table
        move w0, #0
        stb w0, [PEND]
        move w0, #1
        stb w0, [BGCOL]
        move w0, #3
        stb w0, [VCTL]

main:
        sync
        ldb w0, [PAD1]
        and w0, #$3F
        stb w0, [LDAT]

; ---- link receive ---------------------------------------------------

rx:
        ldb w0, [PEND]
        tst w0, w0
        bne dispatch
        ldb w1, [LCNT]
        tst w1, w1
        beq draw
        ldb w0, [LDAT]
        tst w0, w0
        beq rx                  ; NOP padding
        stb w0, [PEND]
dispatch:
        ldb w1, [LCNT]          ; payload bytes buffered so far
        cmp w0, #PKT_SET
        beq op_set
        cmp w0, #PKT_MOV
        beq op_mov
        cmp w0, #PKT_SMOV
        beq op_smov
        cmp w0, #PKT_SELF
        beq op_self
        cmp w0, #PKT_SSTAT
        beq op_sstat
        cmp w0, #PKT_AUX
        beq op_aux
        cmp w0, #PKT_DEL
        beq op_del
        cmp w0, #PKT_CLR
        bne done                ; unknown opcode: drop one byte
        jsr clear_table
done:
        move w0, #0
        stb w0, [PEND]
        br rx

op_self:
        cmp w1, #8
        bcs draw                ; payload incomplete: try again next frame
        move w1, #SELF
        move w2, #8
        br copy

op_sstat:
        cmp w1, #4
        bcs draw
        move w1, #SELF+4
        move w2, #4
        br copy

op_smov:
        cmp w1, #2
        bcs draw
        ldb w0, [LDAT]
        sxt w0
        ldw w2, [SELF]
        add w2, w0
        stw w2, [SELF]
        ldb w0, [LDAT]
        sxt w0
        ldw w2, [SELF+2]
        add w2, w0
        stw w2, [SELF+2]
        br done

op_set:
        cmp w1, #8
        bcs draw
        jsr slotptr
        move w2, #7
        beq skip
copy:                           ; w2 bytes from the link to [w1]
        ldb w0, [LDAT]
        stb w0, [w1]+
        loop w2, copy
        br done

skip:                           ; discard w2 payload bytes
        ldb w0, [LDAT]
        loop w2, skip
        br done

op_mov:
        cmp w1, #3
        bcs draw
        jsr slotptr
        move w2, #2
        beq skip
        ldb w0, [w1]
        tst w0, w0
        beq skip                ; empty slot: ignore the move
        ldb w0, [LDAT]
        sxt w0
        ldw w2, [w1+2]
        add w2, w0
        stw w2, [w1+2]
        ldb w0, [LDAT]
        sxt w0
        ldw w2, [w1+4]
        add w2, w0
        stw w2, [w1+4]
        br done

op_aux:
        cmp w1, #2
        bcs draw
        jsr slotptr
        move w2, #1
        beq skip
        ldb w0, [w1]
        tst w0, w0
        beq skip
        ldb w0, [LDAT]
        stb w0, [w1+6]
        br done

op_del:
        cmp w1, #1
        bcs draw
        jsr slotptr
        beq done
        move w0, #0
        stb w0, [w1]
        br done

; Read the slot byte and point w1 at its record. Returns with Z set when
; the slot does not exist.
slotptr:
        ldb w1, [LDAT]
        cmp w1, #SLOTS
        bcc .bad
        shl w1, #3
        add w1, #TABLE
        rts
.bad:   xor w1, w1
        rts

clear_table:
        move w1, #TABLE
        move w2, #SLOTS*8
        move w0, #0
.loop:  stb w0, [w1]+
        loop w2, .loop
        rts

; Expand the 1-bit 8x8 glyph at w1 (8 row bytes, then a colour byte) into
; the 4-bit pattern at w2. Leaves w1 on the colour byte, w2 after the pattern.
expand:
        ldb w4, [w1+8]
        move w5, #8
.row:   ldb w0, [w1]+
        shl w0, #8
        move w6, #4
.pair:  move w3, #0
        shl w0, #1
        bcc .right
        move w3, w4
        shl w3, #4
.right: shl w0, #1
        bcc .store
        or w3, w4
.store: stb w3, [w2]+
        loop w6, .pair
        loop w5, .row
        rts

; ---- drawing --------------------------------------------------------

draw:
        ldw w6, [SELF]
        ldw w7, [SELF+2]
        move w0, w6             ; the floor scrolls with the player
        sub w0, #80
        stb w0, [SCRX]
        move w0, w7
        sub w0, #60
        stb w0, [SCRY]

        move w1, #TABLE         ; one sprite per table slot
        move w2, #SPRITES
        move w5, #SLOTS
.ent:   ldb w0, [w1]
        tst w0, w0
        beq .hide
        ldw w3, [w1+2]          ; sprite x register = x - self.x + 76 + 8
        sub w3, w6
        add w3, #84
        cmp w3, #168
        bcc .hide
        ldw w4, [w1+4]
        sub w4, w7
        add w4, #64
        cmp w4, #128
        bcc .hide
        stb w3, [w2]
        stb w4, [w2+1]
        ldb w3, [w1+6]
        cmp w0, #KIND_PLAYER
        bne .notplayer
        and w3, #4
        shr w3, #2
        add w3, #PAT_OTHER
        br .put
.notplayer:
        cmp w0, #KIND_PICKUP
        bne .shot
        and w3, #1
        add w3, #PAT_HEAL
        br .put
.shot:  move w3, #PAT_SHOT
.put:   stb w3, [w2+2]
        move w3, #ENABLE
        stb w3, [w2+3]
        br .next
.hide:  move w3, #0
        stb w3, [w2+3]
.next:  add w1, #8
        add w2, #4
        loop w5, .ent

        ldb w3, [SELF+7]        ; the player, turned to its facing
        move w4, w3
        and w3, #3
        shl w3, #1
        add w3, #facing
        move w0, #84
        stb w0, [w2]
        move w0, #64
        stb w0, [w2+1]
        ldb w0, [w3]
        stb w0, [w2+2]
        ldb w0, [w3+1]
        and w4, #8
        beq .alive
        move w0, #0             ; hidden while down
.alive: stb w0, [w2+3]
        add w2, #4

        ldb w3, [SELF+4]        ; five health pips, lit up to hp
        move w4, #10
        move w5, #5
.pip:   move w0, #0
        tst w3, w3
        beq .nopip
        sub w3, #1
        move w0, #ENABLE
.nopip: stb w4, [w2]
        move w1, #10
        stb w1, [w2+1]
        move w1, #PAT_PIP
        stb w1, [w2+2]
        stb w0, [w2+3]
        add w4, #9
        add w2, #4
        loop w5, .pip

        ldw w3, [SELF+5]        ; score as five decimal digits
        move w1, #powers
        move w4, #126
        move w5, #5
.digit: ldw w6, [w1]+
        move w0, #PAT_DIGIT
.sub:   cmp w3, w6
        bcs .emit
        sub w3, w6
        add w0, #1
        br .sub
.emit:  stb w4, [w2]
        move w7, #10
        stb w7, [w2+1]
        stb w0, [w2+2]
        move w7, #ENABLE
        stb w7, [w2+3]
        add w4, #8
        add w2, #4
        loop w5, .digit
        br main

; ---- data -----------------------------------------------------------

facing:                         ; pattern, attributes for up, down, left, right
        .byte PAT_SELF_V, ENABLE
        .byte PAT_SELF_V, ENABLE|FLIP_Y
        .byte PAT_SELF_H, ENABLE|FLIP_X
        .byte PAT_SELF_H, ENABLE

powers: .word 10000, 1000, 100, 10, 1

palette:                        ; sixteen colours, $0RGB
        .word $000, $123, $356, $E54, $889, $4D6, $FD3, $FFF
        .word $4CF, $F67, $EEE, $000, $000, $000, $000, $000

glyphs:                         ; eight rows, then the colour index
        .byte $00,$00,$00,$10,$00,$00,$00,$00, 2    ; floor
        .byte $3C,$7E,$DB,$FF,$FF,$C3,$7E,$3C, 3    ; another player
        .byte $3C,$42,$A5,$81,$81,$A5,$42,$3C, 4    ; stunned player
        .byte $18,$18,$18,$FF,$FF,$18,$18,$18, 5    ; heal pickup
        .byte $18,$3C,$7E,$FF,$FF,$7E,$3C,$18, 6    ; gem pickup
        .byte $00,$00,$18,$3C,$3C,$18,$00,$00, 7    ; shot
        .byte $18,$3C,$7E,$FF,$3C,$3C,$3C,$3C, 8    ; self, vertical
        .byte $08,$0C,$FE,$FF,$FF,$FE,$0C,$08, 8    ; self, horizontal
        .byte $00,$66,$FF,$FF,$7E,$3C,$18,$00, 9    ; health pip
        .byte $3C,$66,$6E,$76,$66,$66,$3C,$00, 10   ; digits 0-9
        .byte $18,$38,$18,$18,$18,$18,$7E,$00, 10
        .byte $3C,$66,$06,$0C,$30,$60,$7E,$00, 10
        .byte $3C,$66,$06,$1C,$06,$66,$3C,$00, 10
        .byte $0C,$1C,$3C,$6C,$7E,$0C,$0C,$00, 10
        .byte $7E,$60,$7C,$06,$06,$66,$3C,$00, 10
        .byte $3C,$66,$60,$7C,$66,$66,$3C,$00, 10
        .byte $7E,$06,$0C,$18,$30,$30,$30,$00, 10
        .byte $3C,$66,$66,$3C,$66,$66,$3C,$00, 10
        .byte $3C,$66,$66,$3E,$06,$66,$3C,$00, 10
