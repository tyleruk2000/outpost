/**
 * Picking up and putting down on a board (CQ-15): the drag with a pointer and the arrow
 * keys, which chess, draughts and peg solitaire do in one way. The same steps are taken on
 * each board.
 */
import { placeAt, SIZE } from "@outpost/shared/games/peg-solitaire";
import { fireEvent, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Board as ChessBoard } from "../chess/board";
import { squareAt as chessSquare, PAWN } from "../chess/engine";
import { Board as DraughtsBoard } from "../draughts/board";
import { type Cell, squareAt as draughtsSquare } from "../draughts/engine";
import { PegBoard } from "../peg-solitaire/board";

interface Case {
  name: string;
  /** The attribute a place's button carries its number in. */
  attribute: string;
  /** The place with a piece that may be dragged, one it may go to, and one it may not. */
  from: number;
  target: number;
  elsewhere: number;
  /** Arrow keys from `from`: the key, and the place the focus goes to. */
  step: [string, number];
  board(props: { picked: number | null; onPlace: (place: number) => void; onCancel: () => void }): ReactElement;
}

const label = (place: number) => `place ${place}`;

const chess: Case = (() => {
  const from = chessSquare(4, 1);
  const target = chessSquare(4, 3);
  const pieces = Array<number>(64).fill(0);
  pieces[from] = PAWN;
  return {
    name: "chess",
    attribute: "data-square",
    from,
    target,
    elsewhere: chessSquare(0, 5),
    step: ["ArrowUp", chessSquare(4, 2)],
    board: ({ picked, onPlace, onCancel }) => (
      <ChessBoard
        board={pieces}
        flipped={false}
        selected={picked}
        targets={new Set([target])}
        marked={null}
        checked={null}
        draggable={(square) => square === from}
        label={label}
        onSquare={onPlace}
        onCancel={onCancel}
      />
    ),
  };
})();

const draughts: Case = (() => {
  const from = draughtsSquare(2, 2);
  const target = draughtsSquare(3, 3);
  const cells = Array<Cell>(64).fill(0 as Cell);
  cells[from] = 1 as Cell;
  return {
    name: "draughts",
    attribute: "data-square",
    from,
    target,
    elsewhere: draughtsSquare(6, 4),
    step: ["ArrowRight", draughtsSquare(4, 2)],
    board: ({ picked, onPlace, onCancel }) => (
      <DraughtsBoard
        board={cells}
        flipped={false}
        selected={picked}
        targets={new Set([target])}
        taking={new Set()}
        marked={null}
        draggable={(square) => square === from}
        label={label}
        onSquare={onPlace}
        onCancel={onCancel}
      />
    ),
  };
})();

const pegs: Case = (() => {
  const from = placeAt(3, 1);
  const target = placeAt(3, 3);
  const holes = Array<boolean>(SIZE * SIZE).fill(false);
  holes[from] = true;
  holes[placeAt(3, 2)] = true;
  return {
    name: "peg solitaire",
    attribute: "data-hole",
    from,
    target,
    elsewhere: placeAt(5, 3),
    step: ["ArrowRight", placeAt(3, 2)],
    board: ({ picked, onPlace, onCancel }) => (
      <PegBoard
        board={holes}
        picked={picked}
        targets={new Set([target])}
        draggable={(place) => place === from}
        label={label}
        onHole={onPlace}
        onCancel={onCancel}
        firstFocus={from}
      />
    ),
  };
})();

const pointer = { pointerId: 7, button: 0, isPrimary: true };

describe.each([chess, draughts, pegs])("picking up and putting down on the $name board", (game) => {
  const onPlace = vi.fn<(place: number) => void>();
  const onCancel = vi.fn<() => void>();
  let under: Element | null = null;
  const capture = vi.fn();

  beforeEach(() => {
    onPlace.mockClear();
    onCancel.mockClear();
    capture.mockClear();
    under = null;
    // jsdom lays nothing out: what is under the pointer is said by the test, and a capture is only noted.
    document.elementFromPoint = () => under;
    HTMLElement.prototype.setPointerCapture = capture;
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const show = (picked: number | null = null) => {
    const view = render(game.board({ picked, onPlace, onCancel }));
    const at = (place: number) => view.container.querySelector<HTMLButtonElement>(`[${game.attribute}="${place}"]`) as HTMLButtonElement;
    const piece = () => at(game.from).querySelector<HTMLElement>("[data-piece], [data-peg]") as HTMLElement;
    return { ...view, at, piece };
  };

  it("drags a piece to a place it can go to: picked up once it has moved, put down where it is let go", () => {
    const { at, piece } = show();
    fireEvent.pointerDown(at(game.from), { ...pointer, clientX: 100, clientY: 100 });
    // A few pixels is a shaky tap, not a drag.
    fireEvent.pointerMove(at(game.from), { ...pointer, clientX: 103, clientY: 104 });
    expect(onPlace).not.toHaveBeenCalled();
    expect(piece().style.transform).toBe("");

    fireEvent.pointerMove(at(game.from), { ...pointer, clientX: 100, clientY: 60 });
    expect(onPlace.mock.calls).toEqual([[game.from]]);
    expect(capture).toHaveBeenCalledWith(7);
    expect(piece().style.transform).toBe("translate(0px, -40px)");
    expect(piece().style.zIndex).toBe("30");
    fireEvent.pointerMove(at(game.from), { ...pointer, clientX: 110, clientY: 40 });
    expect(piece().style.transform).toBe("translate(10px, -60px)");
    expect(onPlace).toHaveBeenCalledTimes(1);

    under = at(game.target);
    fireEvent.pointerUp(at(game.from), { ...pointer, clientX: 110, clientY: 40 });
    expect(onPlace.mock.calls).toEqual([[game.from], [game.target]]);
    expect(piece().style.transform).toBe("");
    expect(piece().style.zIndex).toBe("");

    // The click the browser sends after a drag is not a tap; the next one is.
    fireEvent.click(at(game.from));
    expect(onPlace).toHaveBeenCalledTimes(2);
    vi.runAllTimers();
    fireEvent.click(at(game.from));
    expect(onPlace).toHaveBeenCalledTimes(3);
  });

  it("does not pick up again a piece that is already picked", () => {
    const { at } = show(game.from);
    fireEvent.pointerDown(at(game.from), { ...pointer, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(at(game.from), { ...pointer, clientX: 100, clientY: 60 });
    expect(onPlace).not.toHaveBeenCalled();
    under = at(game.target);
    fireEvent.pointerUp(at(game.from), { ...pointer, clientX: 100, clientY: 60 });
    expect(onPlace.mock.calls).toEqual([[game.target]]);
  });

  it("puts nothing down on a place the piece cannot go to, off the board, or when the drag is called off", () => {
    const { at, piece } = show();
    const drag = () => {
      fireEvent.pointerDown(at(game.from), { ...pointer, clientX: 100, clientY: 100 });
      fireEvent.pointerMove(at(game.from), { ...pointer, clientX: 100, clientY: 60 });
    };
    drag();
    under = at(game.elsewhere);
    fireEvent.pointerUp(at(game.from), { ...pointer, clientX: 100, clientY: 60 });
    vi.runAllTimers();
    drag();
    under = null;
    fireEvent.pointerUp(at(game.from), { ...pointer, clientX: 900, clientY: 900 });
    vi.runAllTimers();
    drag();
    under = at(game.target);
    fireEvent.pointerCancel(at(game.from), { ...pointer, clientX: 100, clientY: 60 });
    expect(piece().style.transform).toBe("");
    // Each drag picked the piece up; none put it down.
    expect(onPlace.mock.calls).toEqual([[game.from], [game.from], [game.from]]);
  });

  it("leaves alone a piece that may not be dragged, another button of the mouse, and another finger", () => {
    const { at, piece } = show();
    fireEvent.pointerDown(at(game.target), { ...pointer, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(at(game.target), { ...pointer, clientX: 100, clientY: 60 });
    fireEvent.pointerDown(at(game.from), { ...pointer, button: 2, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(at(game.from), { ...pointer, clientX: 100, clientY: 60 });
    expect(onPlace).not.toHaveBeenCalled();

    fireEvent.pointerDown(at(game.from), { ...pointer, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(at(game.from), { ...pointer, pointerId: 8, clientX: 100, clientY: 60 });
    expect(onPlace).not.toHaveBeenCalled();
    fireEvent.pointerMove(at(game.from), { ...pointer, clientX: 100, clientY: 60 });
    under = at(game.target);
    fireEvent.pointerUp(at(game.from), { ...pointer, pointerId: 8, clientX: 100, clientY: 60 });
    expect(onPlace.mock.calls).toEqual([[game.from]]);
    expect(piece().style.transform).toBe("translate(0px, -40px)");
  });

  it("is one tab stop: the arrow keys move the focus, a tap is a tap, and Escape calls the move off", () => {
    const { at, container } = show();
    const stops = () => [...container.querySelectorAll<HTMLButtonElement>(`[${game.attribute}]`)].filter((button) => button.tabIndex === 0);
    expect(stops()).toHaveLength(1);
    at(game.from).focus();
    expect(stops()).toEqual([at(game.from)]);

    const [key, next] = game.step;
    fireEvent.keyDown(at(game.from), { key });
    expect(document.activeElement).toBe(at(next));
    expect(stops()).toEqual([at(next)]);
    // A key that is no way to move leaves the focus where it is.
    fireEvent.keyDown(at(next), { key: "a" });
    expect(document.activeElement).toBe(at(next));

    fireEvent.click(at(next));
    expect(onPlace.mock.calls).toEqual([[next]]);
    fireEvent.keyDown(at(next), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
