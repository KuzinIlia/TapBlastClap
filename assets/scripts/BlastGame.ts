import BlastModel, { Cell, Grid } from './BlastModel';
import BoardView, { TileView } from './BoardView';

const { ccclass, property } = cc._decorator;

const BOMB_COLOR = new cc.Color(255, 180, 100);
const TELEPORT_COLOR = new cc.Color(115, 240, 255);

type Booster = 'bomb' | 'teleport';

interface BoosterView {
    mode: Booster;
    button: cc.Button;
    outline: cc.Graphics;
    scale: cc.Vec2;
    hovered: boolean;
}

@ccclass
export default class BlastGame extends cc.Component {
    @property(cc.Label)
    resultTitle: cc.Label = null;

    @property(cc.Label)
    resultScore: cc.Label = null;

    @property(cc.Label)
    scoreLabel: cc.Label = null;

    @property(cc.Label)
    movesLabel: cc.Label = null;

    @property(cc.Label)
    bombCountLabel: cc.Label = null;

    @property(cc.Label)
    teleportCountLabel: cc.Label = null;

    @property(cc.Button)
    bombButton: cc.Button = null;

    @property(cc.Button)
    teleportButton: cc.Button = null;

    @property(cc.Node)
    resultPanel: cc.Node = null;

    @property(cc.Node)
    board: cc.Node = null;

    @property([cc.SpriteFrame])
    tileFrames: cc.SpriteFrame[] = [];

    @property([cc.SpriteFrame])
    superFrames: cc.SpriteFrame[] = [];

    private model: BlastModel;
    private boardView: BoardView;
    private readonly tilePresses = new Map<number, TileView>();
    private animating = false;
    private booster: Booster | null = null;
    private swapFrom: TileView | null = null;
    private previewTile: TileView | null = null;
    private boosterViews: BoosterView[] = [];

    toggleBomb(): void {
        this.toggleBooster('bomb');
    }

    toggleTeleport(): void {
        this.toggleBooster('teleport');
    }

    private toggleBooster(mode: Booster): void {
        if (this.animating || this.model.state !== 'playing' || this.chargesLeft(mode) === 0)
            return;

        this.setBooster(this.booster === mode ? null : mode);
    }

    restartGame(): void {
        cc.director.loadScene('Game');
    }

    start(): void {
        this.model = new BlastModel();
        this.resultPanel.active = false;
        this.boardView = new BoardView(this.board, this.boardCells(), this.tileFrames, this.superFrames, {
            enter: tile => this.setTilePreview(tile),
            leave: tile => this.clearTilePreview(tile),
            press: (tile, id) => this.onTilePress(tile, id),
            release: (tile, id, cancelled) => this.onTileRelease(tile, id, cancelled),
        });

        this.boosterViews = [this.setupBooster('teleport', this.teleportButton), this.setupBooster('bomb', this.bombButton)];
        this.finishTurn();
    }

    onDestroy(): void {
        this.tilePresses.clear();
        if (this.boardView) this.boardView.dispose();
        for (const view of this.boosterViews) {
            const node = view.button.node;

            if (!cc.isValid(node))
                continue;

            node.targetOff(this);
            cc.Tween.stopAllByTarget(node);
        }
    }

    private boardCells(): Grid {
        return Array.from({ length: this.model.getRowsSize() }, (_, row) =>
            Array.from({ length: this.model.getColumnsSize() }, (_, col) => this.model.getColor(row, col)));
    }

    private onTilePress(tile: TileView, id: number): void {
        if (this.animating || this.model.state !== 'playing')
            return;

        this.tilePresses.set(id, tile);
        this.setTilePreview(tile);
    }

    private onTileRelease(tile: TileView, id: number, cancelled: boolean): void {
        this.clearTilePreview(tile);
        const pressedTile = this.tilePresses.get(id);
        this.tilePresses.delete(id);
        if (!cancelled && pressedTile === tile)
            this.onTileClick(tile);
    }

    private onTileClick(tile: TileView): void {
        if (this.animating || this.model.state !== 'playing')
            return;

        if (this.booster === 'teleport') {
            this.selectSwapTile(tile);
            return;
        }

        const turn = this.booster === 'bomb' ? this.model.tryBomb(tile.row, tile.col) : this.model.tryMove(tile.row, tile.col);

        if (!turn) 
            return;
        

        this.boardView.animateBurn(turn, this.beginAnimation(turn.shuffles));
    }

    private selectSwapTile(tile: TileView): void {
        const first = this.swapFrom;

        if (!first || first === tile) {
            this.swapFrom = first === tile ? null : tile;
            this.refreshPreview();
            return;
        }

        const firstCell: Cell = [first.row, first.col];
        const secondCell: Cell = [tile.row, tile.col];

        const result = this.model.trySwap(firstCell, secondCell);

        if (!result)
            return;
        

        this.boardView.animateSwap(firstCell, secondCell, this.beginAnimation(result.shuffles));
    }

    private beginAnimation(shuffles: number): () => void {
        this.animating = true;
        this.setBooster(null);

        let finished = false;
        return () => {
            if (finished)
                return;

            finished = true;
            this.finishTurn(shuffles);
        };
    }

    private finishTurn(shuffles = 0): void {
        if (shuffles > 0)
            this.boardView.refreshFrames(this.boardCells());

        this.updateHud();
        if (this.model.state !== 'playing') {
            if (this.model.state === 'won') {
                this.resultTitle.string = 'Победа!';
            } else {
                this.resultTitle.fontSize = 36;
                this.resultTitle.string = this.model.lossReason === 'out-of-moves' ? 'Ходы закончились' : 'Нет доступных групп';
            }
            this.resultPanel.active = true;
        }

        this.animating = false;
        this.refreshBoosterViews();
    }

    private setBooster(mode: Booster | null): void {
        this.tilePresses.clear();
        this.previewTile = null;
        this.booster = mode;
        this.swapFrom = null;
        this.refreshPreview();
        this.refreshBoosterViews();
    }

    private chargesLeft(mode: Booster): number {
        return mode === 'bomb' ? this.model.bombsLeft : this.model.teleportsLeft;
    }

    private setupBooster(mode: Booster, button: cc.Button): BoosterView {
        const node = button.node;
        const outlineNode = new cc.Node('ActiveOutline');
        node.addChild(outlineNode);

        const view = {mode, button, outline: outlineNode.addComponent(cc.Graphics), scale: cc.v2(node.scaleX, node.scaleY), hovered: false,};

        node.on(cc.Node.EventType.MOUSE_ENTER, () => {
            view.hovered = true;
            this.refreshBoosterView(view);
        }, this);

        node.on(cc.Node.EventType.MOUSE_LEAVE, () => {
            view.hovered = false;
            this.refreshBoosterView(view);
        }, this);

        return view;
    }

    private refreshBoosterViews(): void {
        for (const view of this.boosterViews)
            this.refreshBoosterView(view);
    }

    private refreshBoosterView(view: BoosterView): void {
        const { button, mode, hovered, scale, outline } = view;
        const node = button.node;
        const available = !this.animating && this.model.state === 'playing' && this.chargesLeft(mode) > 0;
        const selected = available && this.booster === mode;
        button.interactable = available;

        const factor = available && hovered ? 1.08 : selected ? 1.04 : 1;
        cc.Tween.stopAllByTarget(node);
        cc.tween(node).to(0.14, { scaleX: scale.x * factor, scaleY: scale.y * factor }, { easing: 'quadOut' }).start();

        outline.clear();

        if (!selected)
            return;

        outline.strokeColor = mode === 'bomb' ? BOMB_COLOR : TELEPORT_COLOR;
        this.drawBoosterOutline(node, outline);
    }

    private drawBoosterOutline(node: cc.Node, outline: cc.Graphics): void {
        const scaleX = node.width / 201;
        const scaleY = node.height / 339;
        const left = 30 * scaleX - node.anchorX * node.width;
        const right = 171 * scaleX - node.anchorX * node.width;
        const bottom = (339 - 300) * scaleY - node.anchorY * node.height;
        const top = (339 - 20) * scaleY - node.anchorY * node.height;

        const radiusX = 55 * scaleX;
        const radiusY = 55 * scaleY;
        const controlX = radiusX * 0.5522848;
        const controlY = radiusY * 0.5522848;

        outline.lineWidth = 5;
        outline.moveTo(left + radiusX, bottom);
        outline.lineTo(right - radiusX, bottom);
        outline.bezierCurveTo(right - radiusX + controlX, bottom, right, bottom + radiusY - controlY, right, bottom + radiusY);
        outline.lineTo(right, top - radiusY);
        outline.bezierCurveTo(right, top - radiusY + controlY, right - radiusX + controlX, top, right - radiusX, top);
        outline.lineTo(left + radiusX, top);
        outline.bezierCurveTo(left + radiusX - controlX, top, left, top - radiusY + controlY, left, top - radiusY);
        outline.lineTo(left, bottom + radiusY);
        outline.bezierCurveTo(left, bottom + radiusY - controlY, left + radiusX - controlX, bottom, left + radiusX, bottom);
        outline.close();
        outline.stroke();
    }

    private setTilePreview(tile: TileView): void {
        if (this.animating || this.model.state !== 'playing')
            return;

        this.previewTile = tile;
        this.refreshPreview();
    }

    private clearTilePreview(tile: TileView): void {
        if (this.previewTile !== tile)
            return;

        this.previewTile = null;
        this.refreshPreview();
    }

    private refreshPreview(): void {
        this.boardView.clearPreview();

        if (this.animating || this.model.state !== 'playing')
            return;

        const target = this.previewTile;
        if (this.booster === 'teleport') {
            if (this.swapFrom)
                this.boardView.drawPreview([[this.swapFrom.row, this.swapFrom.col]], 'teleport');

            if (target && target !== this.swapFrom)
                this.boardView.drawPreview([[target.row, target.col]], 'teleport');

            return;
        }

        if (!target)
            return;

        const { row, col } = target;
        if (this.booster === 'bomb') {
            this.boardView.drawPreview(this.model.getBombCells(row, col), 'bomb');
            return;
        }

        const superCells: Cell[] = this.model.getColor(row, col) === 'all' ? [[row, col]] : this.model.getSuperCells(row, col);

        if (superCells.length > 0) {
            this.boardView.drawPreview(superCells, 'super');
            return;
        }

        const group = this.model.findGroup(row, col);
        if (group.length > 1)
            this.boardView.drawPreview(group, 'group');
    }

    private updateHud(): void {
        const { score, targetScore, movesLeft, bombsLeft, teleportsLeft } = this.model;
        const scoreText = `${score} / ${targetScore}`;
        this.scoreLabel.string = scoreText;
        this.resultScore.string = scoreText;
        this.movesLabel.string = String(movesLeft);
        this.bombCountLabel.string = String(bombsLeft);
        this.teleportCountLabel.string = String(teleportsLeft);
    }
}
