export type TileColor = 0 | 1 | 2 | 3 | 4;
export type SuperTile = 'row' | 'col' | 'area' | 'all';
export type TileValue = TileColor | SuperTile;
export type Grid = (TileValue | null)[][];
export type Cell = [number, number];

export const SUPER_TILE_POOL: readonly SuperTile[] = ['row', 'row', 'row', 'col', 'col', 'col', 'area', 'area', 'area', 'all'];
export const SUPER_TYPES: readonly SuperTile[] = ['row', 'col', 'area', 'all'];
const COLORS: readonly TileColor[] = [0, 1, 2, 3, 4];
const BOARD_ROWS = 9;
const BOARD_COLS = 9;
const DEFAULT_MOVES = 10;
const SUPER_THRESHOLD = 5;
const BOMB_RADIUS = 1;
const SUPER_RADIUS = 1;

export interface SuperSpawn {
    row: number;
    col: number;
    kind: SuperTile;
}
export interface TileDrop {
    col: number;
    fromRow: number;
    toRow: number;
    color: TileValue;
}

export interface BoardResolution {
    shuffles: number;
}

export interface BlastTurn extends BoardResolution {
    removed: Cell[];
    drops: TileDrop[];
    spawn?: SuperSpawn;
}

export default class BlastModel {

    private _score: number;
    private _movesLeft: number;
    private _shuffleCount = 3;
    private _bombsLeft = 3;
    private _teleportsLeft = 5;
    private _state: 'playing' | 'won' | 'lost' = 'playing';
    private _lossReason: 'out-of-moves' | 'no-groups' | null = null;
    readonly targetScore = 700;
    private readonly random: () => number;
    private readonly grid: Grid;

    get score(): number { return this._score; }
    get movesLeft(): number { return this._movesLeft; }
    get shuffleCount(): number { return this._shuffleCount; }
    get bombsLeft(): number { return this._bombsLeft; }
    get teleportsLeft(): number { return this._teleportsLeft; }
    get state(): 'playing' | 'won' | 'lost' { return this._state; }
    get lossReason(): 'out-of-moves' | 'no-groups' | null { return this._lossReason; }

    constructor(
        random: () => number = Math.random,
        initial?: ReadonlyArray<ReadonlyArray<TileValue>>,
        { score, movesLeft }: { score: number; movesLeft: number } = { score: 0, movesLeft: DEFAULT_MOVES },) {
        if (!Number.isSafeInteger(score) || score < 0)
            throw new RangeError('The initial score must be a non-negative safe integer.');

        if (!Number.isInteger(movesLeft) || movesLeft < 0 || movesLeft > DEFAULT_MOVES)
            throw new RangeError('The initial move count must be an integer within the move budget.');

        this._score = score;
        this._movesLeft = movesLeft;
        this.random = random;
        if (initial) {
            if (!initial.length || !initial[0].length || initial.some(row => row.length !== initial[0].length)) {
                throw new RangeError('The initial board must be a non-empty rectangle.');
            }
            this.grid = initial.map(row => row.slice());
        } else {
            this.grid = Array.from({ length: BOARD_ROWS }, () => Array.from({ length: BOARD_COLS }, () => this.randomColor()));

            if (!this.hasMoves())
                this.grid[0][1] = this.grid[0][0];
        }
        this.resolveBoard();
    }

    private randomColor(): TileColor {
        return COLORS[Math.floor(this.random() * COLORS.length)];
    }

    private contains(row: number, col: number): boolean {
        return Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row < this.getRowsSize()
            && col >= 0 && col < this.getColumnsSize();
    }

    getColor(row: number, col: number): TileValue | null {
        return this.contains(row, col) ? this.grid[row][col] : null;
    }

    getRowsSize() {
        return this.grid.length;
    }

    getColumnsSize() {
        return this.grid[0].length;
    }

    findGroup(row: number, col: number): Cell[] {
        const rows = this.getRowsSize();
        const cols = this.getColumnsSize();

        const color = this.getColor(row, col);
        if (typeof color !== 'number')
            return [];

        const visited: boolean[][] = Array.from({ length: rows }, () => Array(cols).fill(false));
        visited[row][col] = true;
        const group: Cell[] = [[row, col]];
        const directions = [[-1, 0], [1, 0], [0, -1], [0, 1]];

        for (let i = 0; i < group.length; i++)
        {
            const [r, c] = group[i];
            for (const [dr, dc] of directions)
            {
                const nextRow = r + dr;
                const nextCol = c + dc;

                if (nextRow < 0 || nextRow >= rows || nextCol < 0 || nextCol >= cols)
                    continue;
                if (visited[nextRow][nextCol] || this.grid[nextRow][nextCol] !== color)
                    continue;

                visited[nextRow][nextCol] = true;
                group.push([nextRow, nextCol]);
            }

        }
        return group;
    }

    getBombCells(row: number, col: number): Cell[] {
        return this.contains(row, col) ? this.getAreaCells(row, col, BOMB_RADIUS) : [];
    }

    private getAreaCells(row: number, col: number, radius: number): Cell[] {
        const cells: Cell[] = [];
        const lastRow = Math.min(this.getRowsSize() - 1, row + radius);
        const lastCol = Math.min(this.getColumnsSize() - 1, col + radius);

        for (let r = Math.max(0, row - radius); r <= lastRow; r++)
            for (let c = Math.max(0, col - radius); c <= lastCol; c++)
                if (this.grid[r][c] !== null)
                    cells.push([r, c]);

        return cells;
    }

    tryBomb(row: number, col: number): BlastTurn | null {
        if (this.state !== 'playing' || this.bombsLeft === 0 || this.movesLeft === 0 || this.score >= this.targetScore)
            return null;

        const cells = this.getBombCells(row, col);

        if (cells.length === 0)
            return null;

        this._bombsLeft--;
        return this.burn(cells);
    }

    trySwap([firstRow, firstCol]: Cell, [secondRow, secondCol]: Cell): BoardResolution | false {
        if (this.state !== 'playing' || this.teleportsLeft === 0 || this.movesLeft === 0 || this.score >= this.targetScore)
            return false;

        const firstColor = this.getColor(firstRow, firstCol);
        const secondColor = this.getColor(secondRow, secondCol);

        if (firstColor == null || secondColor == null || firstColor === secondColor)
            return false;

        this.grid[firstRow][firstCol] = secondColor;
        this.grid[secondRow][secondCol] = firstColor;
        this._teleportsLeft--;
        return this.resolveBoard();
    }

    private collapseAndRefill(): TileDrop[] {
        const rows = this.getRowsSize();
        const cols = this.getColumnsSize();
        const drops: TileDrop[] = [];

        for (let col = 0; col < cols; col++) {
            let writeRow = rows - 1;

            for (let readRow = rows - 1; readRow >= 0; readRow--) {
                const color = this.grid[readRow][col];

                if (color === null)
                    continue;

                this.grid[writeRow][col] = color;
                if (readRow !== writeRow) {
                    drops.push({ col, fromRow: readRow, toRow: writeRow, color });
                }
                writeRow--;
            }

            const missing = writeRow + 1;
            while (writeRow >= 0) {
                const color = this.randomColor();
                this.grid[writeRow][col] = color;
                drops.push({ col, fromRow: writeRow - missing, toRow: writeRow, color });
                writeRow--;
            }
        }
        return drops;
    }

    hasMoves(): boolean {
        const rows = this.getRowsSize();
        const cols = this.getColumnsSize();

        for (let row = 0; row < rows; row++)
            for (let col = 0; col < cols; col++)
            {
                const color = this.grid[row][col];
                if (color === null)
                    continue;

                if (typeof color === 'string')
                    return true;

                if (col + 1 < cols && this.grid[row][col + 1] === color)
                    return true;
                if (row + 1 < rows && this.grid[row + 1][col] === color)
                    return true;
            }
        return false;
    }

    tryMove(row: number, col: number): BlastTurn | null {
        if (this.state !== 'playing' || this.movesLeft === 0 || this.score >= this.targetScore)
            return null;

        const effect = this.getSuperCells(row, col);
        if (effect.length > 0)
            return this.burn(effect);

        const group = this.findGroup(row, col);
        if (group.length < 2)
            return null;

        if (group.length <= SUPER_THRESHOLD)
            return this.burn(group);

        const kind = SUPER_TILE_POOL[Math.floor(this.random() * SUPER_TILE_POOL.length)];
        return this.burn(group, { row, col, kind });
    }

    private burn(cells: Cell[], spawn?: SuperSpawn): BlastTurn {
        const removed = spawn ? cells.filter(([r, c]) => r !== spawn.row || c !== spawn.col) : cells;

        for (const [r, c] of removed)
            this.grid[r][c] = null;

        if (spawn)
            this.grid[spawn.row][spawn.col] = spawn.kind;

        const drops = this.collapseAndRefill();
        this._score += cells.length * 10;
        this._movesLeft--;

        return { removed, drops, spawn, shuffles: this.resolveBoard().shuffles };
    }

    getSuperCells(row: number, col: number): Cell[] {
        const kind = this.getColor(row, col);
        if (typeof kind !== 'string')
            return [];

        if (kind === 'area')
            return this.getAreaCells(row, col, SUPER_RADIUS);

        const cells: Cell[] = [];
        for (let r = 0; r < this.getRowsSize(); r++)
            for (let c = 0; c < this.getColumnsSize(); c++) {
                const hit = kind === 'all' || (kind === 'row' && r === row) || (kind === 'col' && c === col);

                if (hit && this.grid[r][c] !== null)
                    cells.push([r, c]);
            }

        return cells;
    }

    private resolveBoard(): BoardResolution {
        let shuffles = 0;
        if (this.score >= this.targetScore) {
            this._state = 'won';
        } else if (this.movesLeft === 0) {
            this._state = 'lost';
            this._lossReason = 'out-of-moves';
        } else {
            while (!this.hasMoves() && this.shuffleCount > 0) {
                this.shuffleColors();
                this._shuffleCount--;
                shuffles++;
            }
            if (!this.hasMoves()) {
                this._state = 'lost';
                this._lossReason = 'no-groups';
            }
        }
        return { shuffles };
    }

    private shuffleColors(): void {
        const rows = this.getRowsSize();
        const cols = this.getColumnsSize();
        const colors: Grid[number] = [];

        for (let row = 0; row < rows; row++)
            for (let col = 0; col < cols; col++) {
                colors.push(this.getColor(row, col));
            }

        for (let i = colors.length - 1; i > 0; i--) {
            const j = Math.floor(this.random() * (i + 1));
            [colors[i], colors[j]] = [colors[j], colors[i]];
        }

        let index = 0;
        for (let row = 0; row < rows; row++)
            for (let col = 0; col < cols; col++) {
                this.grid[row][col] = colors[index++];
            }
    }
}
