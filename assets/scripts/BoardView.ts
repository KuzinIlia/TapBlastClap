import { BlastTurn, Cell, Grid, TileValue, SUPER_TYPES } from './BlastModel';

const CELL_WIDTH = 69;
const CELL_HEIGHT = 77;
const TILE_WIDTH = 68;
const TILE_HEIGHT = 76;
const PREVIEW_EDGE_INSET = 1;
const PREVIEW_CORNER_RADIUS = 9;

const PREVIEW_COLORS = {
    group: new cc.Color(160, 220, 255, 115),
    super: new cc.Color(155, 185, 255, 135),
    bomb: new cc.Color(200, 170, 255, 115),
    teleport: new cc.Color(150, 255, 230, 115),
};

export interface TileView {
    node: cc.Node;
    row: number;
    col: number;
}

export default class BoardView {
    private readonly rows: number;
    private readonly cols: number;
    private readonly tiles: (TileView | null)[][];
    private readonly tileNodes = new Set<cc.Node>();
    private readonly preview: cc.Graphics;
    private disposed = false;

    constructor(
        private readonly board: cc.Node,
        cells: Grid,
        private readonly tileFrames: cc.SpriteFrame[],
        private readonly superFrames: cc.SpriteFrame[],
        private readonly input: {
            enter: (tile: TileView) => void;
            leave: (tile: TileView) => void;
            press: (tile: TileView, id: number) => void;
            release: (tile: TileView, id: number, cancelled: boolean) => void;
        },
    ) {
        this.rows = cells.length;
        this.cols = cells[0].length;
        this.board.setContentSize(this.cols * CELL_WIDTH, this.rows * CELL_HEIGHT);
        this.tiles = cells.map((row, r) => row.map((color, c) => color === null ? null : this.createTile(r, c, color)));

        const previewNode = new cc.Node('TilePreview');
        previewNode.zIndex = 1;
        this.board.addChild(previewNode);
        this.preview = previewNode.addComponent(cc.Graphics);
    }

    dispose(): void {
        this.disposed = true;
        this.tileNodes.forEach(node => {
            cc.Tween.stopAllByTarget(node);
            this.destroyTile(node);
        });

        if (cc.isValid(this.preview.node))
            this.preview.node.destroy();
    }

    refreshFrames(cells: Grid): void {
        for (const row of this.tiles) {
            for (const tile of row) {
                if (!tile)
                    continue;

                const color = cells[tile.row][tile.col];

                if (color !== null)
                    tile.node.getComponent(cc.Sprite).spriteFrame = this.frameFor(color);
            }
        }
    }

    animateBurn(turn: BlastTurn, finish: () => void): void {
        if (turn.spawn) {
            const { row, col, kind } = turn.spawn;
            const sprite = this.tiles[row][col].node.getComponent(cc.Sprite);
            sprite.spriteFrame = this.frameFor(kind);
        }

        let remaining = turn.removed.length;

        if (remaining === 0) {
            this.animateDrops(turn.drops, finish);
            return;
        }

        for (const [row, col] of turn.removed) {
            const node = this.tiles[row][col].node;
            this.tiles[row][col] = null;
            cc.tween(node)
                .to(0.13, { scale: 0.18, opacity: 0 }, { easing: 'quadIn' })
                .call(() => {
                    if (this.disposed)
                        return;

                    this.destroyTile(node);
                    if (--remaining === 0) this.animateDrops(turn.drops, finish);
                }).start();
        }
    }

    animateSwap(firstCell: Cell, secondCell: Cell, finish: () => void): void {
        const [firstRow, firstCol] = firstCell;
        const [secondRow, secondCol] = secondCell;
        const first = this.tiles[firstRow][firstCol];
        const second = this.tiles[secondRow][secondCol];
        this.tiles[firstRow][firstCol] = second;
        this.tiles[secondRow][secondCol] = first;
        [second.row, second.col] = firstCell;
        [first.row, first.col] = secondCell;

        let remaining = 2;
        for (const moved of [first, second]) {
            cc.tween(moved.node)
                .to(0.22, { position: this.position(moved.row, moved.col) }, { easing: 'quadInOut' })
                .call(() => { if (!this.disposed && --remaining === 0) finish(); })
                .start();
        }
    }

    clearPreview(): void {
        this.preview.clear();
    }

    drawPreview(cells: Cell[], kind: keyof typeof PREVIEW_COLORS): void {
        this.preview.fillColor = PREVIEW_COLORS[kind];

        const width = TILE_WIDTH - 2 * PREVIEW_EDGE_INSET;
        const height = TILE_HEIGHT - 2 * PREVIEW_EDGE_INSET;
        for (const [row, col] of cells) {
            const { x, y } = this.position(row, col);
            this.preview.roundRect(x - width / 2, y - height / 2, width, height, PREVIEW_CORNER_RADIUS);
        }
        this.preview.fill();
    }

    private createTile(row: number, col: number, color: TileValue, startRow = row): TileView {
        const node = new cc.Node('Tile');
        const tile = { node, row, col };
        const sprite = node.addComponent(cc.Sprite);

        sprite.sizeMode = cc.Sprite.SizeMode.CUSTOM;
        sprite.spriteFrame = this.frameFor(color);
        node.setContentSize(TILE_WIDTH, TILE_HEIGHT);
        node.setPosition(this.position(startRow, col));
        this.board.addChild(node);
        this.tileNodes.add(node);

        node.on(cc.Node.EventType.MOUSE_ENTER, () => this.input.enter(tile), this);
        node.on(cc.Node.EventType.MOUSE_LEAVE, () => this.input.leave(tile), this);
        node.on(cc.Node.EventType.TOUCH_START, (event: cc.Event.EventTouch) => {
            this.input.press(tile, event.getID());
        }, this);

        node.on(cc.Node.EventType.TOUCH_CANCEL, (event: cc.Event.EventTouch) => {
            this.input.release(tile, event.getID(), true);
        }, this);

        node.on(cc.Node.EventType.TOUCH_END, (event: cc.Event.EventTouch) => {
            this.input.release(tile, event.getID(), false);
        }, this);

        return tile;
    }

    private destroyTile(node: cc.Node): void {
        this.tileNodes.delete(node);
        if (cc.isValid(node)) {
            node.targetOff(this);
            node.removeFromParent();
            node.destroy();
        }
    }

    private animateDrops(drops: BlastTurn['drops'], finish: () => void): void {
        let remaining = drops.length;
        if (remaining === 0) {
            finish();
            return;
        }
        for (const { col, fromRow, toRow, color } of drops) {
            let tile: TileView;
            if (fromRow < 0) {
                tile = this.createTile(toRow, col, color, fromRow);
            } else {
                tile = this.tiles[fromRow][col];
                this.tiles[fromRow][col] = null;
                tile.row = toRow;
            }
            this.tiles[toRow][col] = tile;

            cc.tween(tile.node)
                .to(0.28, { position: this.position(toRow, col) }, { easing: 'quadIn' })
                .call(() => { if (!this.disposed && --remaining === 0) finish(); })
                .start();
        }
    }

    private frameFor(value: TileValue): cc.SpriteFrame {
        return typeof value === 'number' ? this.tileFrames[value] : this.superFrames[SUPER_TYPES.indexOf(value)];
    }

    private position(row: number, col: number): cc.Vec3 {
        return cc.v3(
            (col - (this.cols - 1) / 2) * CELL_WIDTH,
            ((this.rows - 1) / 2 - row) * CELL_HEIGHT,
            0,
        );
    }
}
