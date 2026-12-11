import { $ } from 'bun'

/**
 * A shallow, blob-less, sparse clone of `repo` in `dir` holding only the paths
 * `sparse` selects (its arguments to `git sparse-checkout set`), checked out at
 * `commit`. `ready` is a file the checkout must hold: a `--no-checkout` clone can
 * already sit at the commit with nothing on disk.
 */
export const checkoutPinned = async ({
    repo,
    dir,
    commit,
    sparse,
    ready
}: {
    repo: string
    dir: string
    commit: string
    sparse: string[]
    ready: string
}): Promise<void> => {
    if (!(await Bun.file(`${dir}.git/HEAD`).exists()))
        await $`git clone --quiet --depth 1 --filter=blob:none --sparse --no-checkout ${repo} ${dir}`
    // Re-set every run, so a checkout made for other paths switches over.
    await $`git -C ${dir} sparse-checkout set ${sparse}`

    const head = (await $`git -C ${dir} rev-parse HEAD`.nothrow().text()).trim()
    if (head === commit && (await Bun.file(ready).exists())) return

    if (head !== commit) await $`git -C ${dir} fetch --quiet --depth 1 origin ${commit}`
    await $`git -C ${dir} checkout --quiet ${commit}`
}
