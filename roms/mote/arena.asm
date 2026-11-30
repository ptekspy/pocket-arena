; Pocket Arena client for the Mote.
;
; Each frame: send the pad as the input byte, apply every complete packet
; waiting in the link port to the self block and the entity table, then
; redraw the 64x64 window of the arena centred on the player.
;
; RAM layout (see docs/arena-protocol.md):
;   $0100  self block   x.lo x.hi y.lo y.hi hp score.lo score.hi aux
;   $0200  entity table 24 records of 8 bytes: kind id x.lo x.hi y.lo y.hi aux 0

.equ PAD,   $0F00
.equ VCTL,  $0F01
.equ LDAT,  $0F08
.equ LCNT,  $0F0A

.equ SELF,  $0100
.equ PEND,  $0110           ; opcode of a packet still waiting for its payload
.equ GX0,   $0111           ; first ground-dot column
.equ SX,    $0112           ; screen position of the shape being drawn
.equ SY,    $0113
.equ KIND,  $0114
.equ PTRLO, $0115           ; saved table pointer
.equ PTRHI, $0116
.equ CNT,   $0117
.equ TABLE, $0200
.equ SLOTS, 24

.equ PKT_SELF,  $01
.equ PKT_SMOV,  $02
.equ PKT_SSTAT, $03
.equ PKT_SET,   $10
.equ PKT_MOV,   $11
.equ PKT_AUX,   $12
.equ PKT_DEL,   $13
.equ PKT_CLR,   $14

.equ CENTRE, 31             ; screen coordinate of the player

.org $1000
        jmp start
        jmp irq
irq:    rti

start:
        call clear_table
        ldi r0, 0
        st r0, [PEND]

main:
        wait
        ld r0, [PAD]
        st r0, [LDAT]

; ---- link receive ---------------------------------------------------

rx:
        ld r0, [PEND]
        or r0, r0
        jnz dispatch
        ld r1, [LCNT]
        or r1, r1
        jz draw
        ld r0, [LDAT]
        or r0, r0
        jz rx                   ; NOP padding
        st r0, [PEND]
dispatch:
        ld r1, [LCNT]           ; payload bytes buffered so far
        cmpi r0, PKT_SET
        jz op_set
        cmpi r0, PKT_MOV
        jz op_mov
        cmpi r0, PKT_SMOV
        jz op_smov
        cmpi r0, PKT_SELF
        jz op_self
        cmpi r0, PKT_SSTAT
        jz op_sstat
        cmpi r0, PKT_AUX
        jz op_aux
        cmpi r0, PKT_DEL
        jz op_del
        cmpi r0, PKT_CLR
        jnz done                ; unknown opcode: drop one byte
        call clear_table
done:
        ldi r0, 0
        st r0, [PEND]
        jmp rx

op_self:
        cmpi r1, 8
        jc draw                 ; payload incomplete: try again next frame
        ldp p0, #SELF
        ldi r2, 8
        jmp copy

op_sstat:
        cmpi r1, 4
        jc draw
        ldp p0, #SELF+4
        ldi r2, 4
        jmp copy

op_smov:
        cmpi r1, 2
        jc draw
        ldp p0, #SELF
        ld r0, [LDAT]
        call add16s
        ld r0, [LDAT]
        call add16s
        jmp done

op_set:
        cmpi r1, 8
        jc draw
        call slotptr
        ldi r2, 7
        jnc skip
copy:                           ; r2 bytes from the link to [p0]
        ld r0, [LDAT]
        st r0, [p0]
        inp p0
        dec r2
        jnz copy
        jmp done

skip:                           ; discard r2 payload bytes
        ld r0, [LDAT]
        dec r2
        jnz skip
        jmp done

op_mov:
        cmpi r1, 3
        jc draw
        call slotptr
        ldi r2, 2
        jnc skip
        ld r0, [p0]
        or r0, r0
        jz skip                 ; empty slot: ignore the move
        inp p0
        inp p0
        ld r0, [LDAT]
        call add16s
        ld r0, [LDAT]
        call add16s
        jmp done

op_aux:
        cmpi r1, 2
        jc draw
        call slotptr
        ldi r2, 1
        jnc skip
        ld r0, [p0]
        or r0, r0
        jz skip
        ldi r0, 6
        adp p0, r0
        ld r0, [LDAT]
        st r0, [p0]
        jmp done

op_del:
        cmpi r1, 1
        jc draw
        call slotptr
        jnc done
        ldi r0, 0
        st r0, [p0]
        jmp done

; Read the slot byte and point p0 at its record. C is set when the slot
; exists; with C clear nothing else is defined.
slotptr:
        ld r0, [LDAT]
        cmpi r0, SLOTS
        jnc .bad
        mov r1, r0
        shl r0
        shl r0
        shl r0
        shr r1
        shr r1
        shr r1
        shr r1
        shr r1
        addi r1, >TABLE
        pack p0
        sec
.bad:   ret

; Add the signed byte in r0 to the 16-bit value at [p0]; p0 advances by 2.
add16s:
        ldi r1, 0
        or r0, r0
        jn .neg
        jmp .go
.neg:   ldi r1, $FF
.go:    ld r2, [p0]
        add r2, r0
        st r2, [p0]
        inp p0
        ld r2, [p0]
        adc r2, r1
        st r2, [p0]
        inp p0
        ret

clear_table:
        ldp p0, #TABLE
        ldi r0, 0
        ldi r1, SLOTS*8
.loop:  st r0, [p0]
        inp p0
        dec r1
        jnz .loop
        ret

; ---- drawing --------------------------------------------------------

draw:
        ldi r0, 1
        st r0, [VCTL]           ; clear the screen

        ; ground dots every 16 world units, so movement is visible
        ldi r0, CENTRE
        ld r1, [SELF]
        sub r0, r1
        andi r0, 15
        st r0, [GX0]
        ldi r1, CENTRE
        ld r0, [SELF+2]
        sub r1, r0
        andi r1, 15
.row:   ld r0, [GX0]
.dot:   call plot
        addi r0, 16
        cmpi r0, 64
        jc .dot
        addi r1, 16
        cmpi r1, 64
        jc .row

        ; health pips along the top edge
        ld r2, [SELF+4]
        st r2, [CNT]
        ldi r0, 1
        ldi r1, 1
.pip:   ld r2, [CNT]
        or r2, r2
        jz .self
        dec r2
        st r2, [CNT]
        call plot
        inc r0
        call plot
        inc r0
        inc r0
        jmp .pip

        ; the player: a block with a nub showing the facing, hidden while down
.self:  ld r0, [SELF+7]
        andi r0, 8
        jnz entities
        ldi r0, CENTRE
        st r0, [SX]
        st r0, [SY]
        ldp p0, #shape_self
        call drawshape
        ld r0, [SELF+7]
        andi r0, 3
        mov r1, r0
        shl r0
        add r0, r1
        ldp p0, #nubs
        adp p0, r0
        call drawshape

entities:
        ldp p0, #TABLE
        ldi r0, SLOTS
        st r0, [CNT]
.loop:  ld r0, [p0]
        or r0, r0
        jz .next
        st r0, [KIND]
        unpk p0
        st r0, [PTRLO]
        st r1, [PTRHI]
        inp p0
        inp p0
        ld r0, [p0]             ; screen x = x - self.x + CENTRE, 16 bits
        inp p0
        ld r1, [p0]
        inp p0
        ld r2, [SELF]
        sub r0, r2
        ld r2, [SELF+1]
        sbc r1, r2
        addi r0, CENTRE
        adci r1, 0
        or r1, r1
        jnz .restore            ; off screen
        st r0, [SX]
        ld r0, [p0]
        inp p0
        ld r1, [p0]
        inp p0
        ld r2, [SELF+2]
        sub r0, r2
        ld r2, [SELF+3]
        sbc r1, r2
        addi r0, CENTRE
        adci r1, 0
        or r1, r1
        jnz .restore
        st r0, [SY]
        ld r2, [p0]             ; aux
        ld r0, [KIND]
        cmpi r0, 1
        jnz .notplayer
        ldp p0, #shape_other
        andi r2, 4
        jz .draw
        ldp p0, #shape_stun
        jmp .draw
.notplayer:
        cmpi r0, 2
        jnz .shot
        ldp p0, #shape_heal
        andi r2, 1
        jz .draw
        ldp p0, #shape_gem
        jmp .draw
.shot:  ldp p0, #shape_shot
.draw:  call drawshape
.restore:
        ld r0, [PTRLO]
        ld r1, [PTRHI]
        pack p0
.next:  ldi r0, 8
        adp p0, r0
        ld r0, [CNT]
        dec r0
        st r0, [CNT]
        jnz .loop
        jmp main

; Draw the offset list at p0 (pairs of dx, dy ended by $80) around (SX, SY).
drawshape:
        ld r0, [p0]
        cmpi r0, $80
        jz .done
        inp p0
        ld r1, [p0]
        inp p0
        ld r2, [SX]
        add r0, r2
        ld r2, [SY]
        add r1, r2
        call plot
        jmp drawshape
.done:  ret

; Set the pixel at x = r0, y = r1; coordinates off the screen are ignored.
; Keeps r0 and r1; uses r2, r3 and p1.
plot:
        cmpi r0, 64
        jnc .out
        cmpi r1, 64
        jnc .out
        mov r2, r1              ; address = $0C00 + y * 8 + x / 8
        shl r2
        shl r2
        shl r2
        mov r3, r1
        shr r3
        shr r3
        shr r3
        shr r3
        shr r3
        addi r3, $0C
        pack p1
        mov r2, r0
        shr r2
        shr r2
        shr r2
        adp p1, r2
        mov r2, r0              ; mask = $80 >> (x & 7)
        andi r2, 7
        ldi r3, $80
        jz .set
.shift: shr r3
        dec r2
        jnz .shift
.set:   ld r2, [p1]
        or r2, r3
        st r2, [p1]
.out:   ret

; ---- shapes ---------------------------------------------------------

shape_self:
        .byte -1,-1, 0,-1, 1,-1, -1,0, 0,0, 1,0, -1,1, 0,1, 1,1, $80
nubs:
        .byte 0,-3, $80         ; facing up
        .byte 0,3, $80          ; down
        .byte -3,0, $80         ; left
        .byte 3,0, $80          ; right
shape_other:
        .byte 0,-2, -1,-1, 1,-1, -2,0, 2,0, -1,1, 1,1, 0,2, $80
shape_stun:
        .byte -1,-1, 1,-1, 0,0, -1,1, 1,1, $80
shape_heal:
        .byte 0,-1, -1,0, 0,0, 1,0, 0,1, $80
shape_gem:
        .byte 0,-1, -1,0, 1,0, 0,1, $80
shape_shot:
        .byte 0,0, 1,0, 0,1, 1,1, $80
