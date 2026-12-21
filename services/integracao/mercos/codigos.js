const { QueryTypes } = require('sequelize');

/*
 * Integração Mercos — código da Mercos por empresa dos cadastros que, no desktop, têm um código só para todas as
 * empresas (docs/integracao_mercos/decisoes.md, "Código da Mercos por empresa"; script_integracao_mercos_codigos_empresa.sql).
 *
 *   OBJETO                      cadastro do SAX (REGISTRO_ID)   coluna do desktop
 *   GRUPO_PRODUTO               cad_pgru.CODIGO                 cad_pgru.MERCOS_ID
 *   SUBGRUPO_PRODUTO            subgrupos.ID                    subgrupos.MERCOS_ID
 *   TABELA_PRECO                tab_precos.CODIGO               tab_precos.MERCOS_ID
 *   CARACTERISTICA_GRADE        carac_grade.CODIGO              carac_grade.MERCOS_ID
 *   ITEM_CARACTERISTICA_GRADE   itens_carac.CODIGO              item_caracteristica_grade_mercos.MERCOS_ID
 *   COLABORADOR                 cad_vend.CODIGO                 cad_vend.MERCOS_ID (usuário da Mercos)
 *
 * A web guarda o código de cada empresa em publico.mercos_codigo_empresa. Sem linha da empresa, o código do desktop
 * é ADOTADO (gravado na linha da empresa) quando:
 *   - a base usa uma conta Mercos só (todas as empresas com a integração ativa têm o mesmo CompanyToken); ou
 *   - com contas diferentes, a função `conferir` (quem chama) confirma na Mercos desta empresa que o código existe e é
 *     do mesmo registro (ex.: GET /categorias/{código} com o mesmo nome).
 * Sem adoção, o registro fica sem código nesta empresa e o envio cria um novo na conta dela.
 * Ao gravar um código, a coluna do desktop também recebe o código quando a base usa uma conta só (o desktop continua
 * vendo o mesmo código, como antes); com contas diferentes, a coluna do desktop não é mexida.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const n = (v) => Number(v) || 0;
const valido = (v) => { const t = texto(v); return t !== '' && t !== '0'; };

/** Coluna do desktop de cada objeto: [banco, tabela, chave, coluna, numérica]. */
const LEGADO = {
    GRUPO_PRODUTO: ['publico', 'cad_pgru', 'CODIGO', 'MERCOS_ID', true],
    SUBGRUPO_PRODUTO: ['publico', 'subgrupos', 'ID', 'MERCOS_ID', true],
    TABELA_PRECO: ['publico', 'tab_precos', 'CODIGO', 'MERCOS_ID', true],
    CARACTERISTICA_GRADE: ['publico', 'carac_grade', 'CODIGO', 'MERCOS_ID', false],
    COLABORADOR: ['publico', 'cad_vend', 'CODIGO', 'MERCOS_ID', true],
};
const OBJETOS = [...Object.keys(LEGADO), 'ITEM_CARACTERISTICA_GRADE'];
const T = () => `${B('publico')}.mercos_codigo_empresa`;

// ------------------------------------------------------------------------------------------------ conta única

/** Cache curto da "conta única" (a fila consulta muitas vezes por rodada). Os testes trocam `config.contas`. */
const config = { validadeMs: 60000, contas: null };
let cache = { em: 0, chave: '', valor: null };

/** CompanyToken de cada empresa com a integração ativa: Map(empresa → token). */
async function contasAtivas() {
    if (config.contas) return config.contas();
    const cfg = require('./configuracao');
    const lista = await cfg.empresasAtivas();
    return new Map(lista.map((c) => [c.empresaId, texto(c.companyToken)]));
}

/** A base usa uma conta Mercos só (ou a empresa tem a mesma conta de todas as outras ativas)? */
async function contaUnica(empresa) {
    const chave = `${require('../../../utils/banco_empresa').banco('publico')}`;
    if (!config.contas && cache.chave === chave && Date.now() - cache.em < config.validadeMs && cache.valor) return calcular(cache.valor, empresa);
    const contas = await contasAtivas();
    if (!config.contas) cache = { em: Date.now(), chave, valor: contas };
    return calcular(contas, empresa);
}
function calcular(contas, empresa) {
    const tokens = new Set([...contas.values()].filter(Boolean));
    const propria = contas.get(n(empresa));
    if (propria) tokens.add(propria);
    return tokens.size <= 1;
}
function limparCache() { cache = { em: 0, chave: '', valor: null }; }

// ------------------------------------------------------------------------------------------------ leitura

/** Linha da empresa: código ou ''. */
async function daEmpresa(empresa, objeto, registro, transaction = null) {
    const [l] = await consultar(`SELECT MERCOS_ID AS m FROM ${T()} WHERE EMPRESA_ID = :e AND OBJETO = :o AND REGISTRO_ID = :r LIMIT 1`,
        { e: n(empresa), o: objeto, r: n(registro) }, transaction);
    return l ? texto(l.m) : '';
}

/** Código do desktop (coluna do cadastro ou item_caracteristica_grade_mercos) ou ''. */
async function doDesktop(objeto, registro, transaction = null) {
    if (objeto === 'ITEM_CARACTERISTICA_GRADE') {
        const [l] = await consultar(`SELECT TRIM(MERCOS_ID) AS m FROM ${B('publico')}.item_caracteristica_grade_mercos
            WHERE CARACTERISTICA_ID = :r AND TRIM(IFNULL(MERCOS_ID, '')) NOT IN ('', '0') ORDER BY ID LIMIT 1`, { r: n(registro) }, transaction);
        return l ? texto(l.m) : '';
    }
    const [banco, tabela, chave, coluna] = LEGADO[objeto];
    const [l] = await consultar(`SELECT ${coluna} AS m FROM ${B(banco)}.${tabela} WHERE ${chave} = :r`, { r: n(registro) }, transaction);
    return l && valido(l.m) ? texto(l.m) : '';
}

async function adotar(empresa, objeto, registro, mercos, transaction = null) {
    await executar(`INSERT IGNORE INTO ${T()} (EMPRESA_ID, OBJETO, REGISTRO_ID, MERCOS_ID, DATA_ALTERACAO) VALUES (:e, :o, :r, :m, NOW())`,
        { e: n(empresa), o: objeto, r: n(registro), m: texto(mercos) }, transaction);
}

/**
 * Código da Mercos do registro na empresa ('' sem código). opcoes.conferir(codigo) → true quando o código do desktop é
 * mesmo deste registro na Mercos desta empresa (só usado com contas diferentes); sem ela, com contas diferentes, o
 * código do desktop não é adotado.
 */
async function codigo(empresa, objeto, registro, { conferir = null, transaction = null } = {}) {
    if (!OBJETOS.includes(objeto)) throw new Error(`Objeto sem código por empresa: ${objeto}`);
    const proprio = await daEmpresa(empresa, objeto, registro, transaction);
    if (valido(proprio)) return proprio;
    const antigo = await doDesktop(objeto, registro, transaction);
    if (!antigo) return '';
    let adota = await contaUnica(empresa);
    if (!adota && conferir) adota = !!(await conferir(antigo));
    if (!adota) return '';
    await adotar(empresa, objeto, registro, antigo, transaction);
    return antigo;
}

/**
 * Código que vale para a empresa, SEM gravar nada (para as telas): { codigo, origem } com origem 'empresa' (linha da
 * empresa), 'desktop' (código do desktop, que vale com uma conta Mercos só) ou '' (sem código).
 */
async function efetivo(empresa, objeto, registro, { transaction = null } = {}) {
    const proprio = await daEmpresa(empresa, objeto, registro, transaction);
    if (valido(proprio)) return { codigo: proprio, origem: 'empresa' };
    const antigo = await doDesktop(objeto, registro, transaction);
    if (antigo && await contaUnica(empresa)) return { codigo: antigo, origem: 'desktop' };
    return { codigo: '', origem: '' };
}

/** Outro registro que já usa o código na empresa (linha da empresa ou, com uma conta só, a coluna do desktop): id ou 0. */
async function outroComCodigo(empresa, objeto, registro, mercos, { transaction = null } = {}) {
    if (!valido(mercos)) return 0;
    const [l] = await consultar(`SELECT REGISTRO_ID AS r FROM ${T()} WHERE EMPRESA_ID = :e AND OBJETO = :o AND MERCOS_ID = :m AND REGISTRO_ID <> :r LIMIT 1`,
        { e: n(empresa), o: objeto, m: texto(mercos), r: n(registro) }, transaction);
    if (l) return n(l.r);
    if (objeto === 'ITEM_CARACTERISTICA_GRADE' || !(await contaUnica(empresa))) return 0;
    const [banco, tabela, chave, coluna, numerica] = LEGADO[objeto];
    const candidatos = await consultar(`SELECT ${chave} AS r FROM ${B(banco)}.${tabela} WHERE ${coluna} = :m AND ${chave} <> :r`,
        { m: numerica ? n(mercos) : texto(mercos), r: n(registro) }, transaction);
    // o código do desktop só conta se o registro não tem outro código próprio na empresa
    for (const c of candidatos) if (!valido(await daEmpresa(empresa, objeto, c.r, transaction))) return n(c.r);
    return 0;
}

/** Códigos de vários registros na empresa: Map(registro → código), sem conferir na Mercos. */
async function codigos(empresa, objeto, registros, { transaction = null } = {}) {
    const lista = [...new Set((registros || []).map(n).filter((x) => x > 0))];
    const mapa = new Map();
    for (const r of lista) {
        const c = await codigo(empresa, objeto, r, { transaction });
        if (c) mapa.set(r, c);
    }
    return mapa;
}

/** Registro do SAX com o código da Mercos na empresa (0 sem): a linha da empresa ou, com conta única, a coluna do desktop. */
async function registro(empresa, objeto, mercos, { transaction = null } = {}) {
    if (!valido(mercos)) return 0;
    const [l] = await consultar(`SELECT REGISTRO_ID AS r FROM ${T()} WHERE EMPRESA_ID = :e AND OBJETO = :o AND MERCOS_ID = :m ORDER BY ID LIMIT 1`,
        { e: n(empresa), o: objeto, m: texto(mercos) }, transaction);
    if (l) return n(l.r);
    if (objeto === 'ITEM_CARACTERISTICA_GRADE' || !(await contaUnica(empresa))) return 0;
    const [banco, tabela, chave, coluna, numerica] = LEGADO[objeto];
    const [d] = await consultar(`SELECT ${chave} AS r FROM ${B(banco)}.${tabela} WHERE ${coluna} = :m ORDER BY ${chave} LIMIT 1`,
        { m: numerica ? n(mercos) : texto(mercos) }, transaction);
    if (!d) return 0;
    // Só adota se a empresa ainda não tem outro código para o registro
    if (!valido(await daEmpresa(empresa, objeto, d.r, transaction))) await adotar(empresa, objeto, d.r, mercos, transaction);
    return n(d.r);
}

// ------------------------------------------------------------------------------------------------ gravação

/** Grava (ou apaga, com mercos vazio) o código do registro na empresa; com conta única, também na coluna do desktop. */
async function gravar(empresa, objeto, registro, mercos, { transaction = null } = {}) {
    if (!OBJETOS.includes(objeto)) throw new Error(`Objeto sem código por empresa: ${objeto}`);
    const repl = { e: n(empresa), o: objeto, r: n(registro), m: texto(mercos) };
    if (!valido(mercos)) {
        await executar(`DELETE FROM ${T()} WHERE EMPRESA_ID = :e AND OBJETO = :o AND REGISTRO_ID = :r`, repl, transaction);
    } else {
        await executar(`INSERT INTO ${T()} (EMPRESA_ID, OBJETO, REGISTRO_ID, MERCOS_ID, DATA_ALTERACAO) VALUES (:e, :o, :r, :m, NOW())
            ON DUPLICATE KEY UPDATE MERCOS_ID = VALUES(MERCOS_ID), DATA_ALTERACAO = NOW()`, repl, transaction);
    }
    if (!(await contaUnica(empresa))) return;
    if (objeto === 'ITEM_CARACTERISTICA_GRADE') {
        if (!valido(mercos)) return;
        const [ja] = await consultar(`SELECT ID AS id FROM ${B('publico')}.item_caracteristica_grade_mercos WHERE CARACTERISTICA_ID = :r ORDER BY ID LIMIT 1`, repl, transaction);
        if (ja) await executar(`UPDATE ${B('publico')}.item_caracteristica_grade_mercos SET MERCOS_ID = :m WHERE ID = :id`, { ...repl, id: n(ja.id) }, transaction);
        else await executar(`INSERT INTO ${B('publico')}.item_caracteristica_grade_mercos (CARACTERISTICA_ID, MERCOS_ID) VALUES (:r, :m)`, repl, transaction);
        return;
    }
    const [banco, tabela, chave, coluna, numerica] = LEGADO[objeto];
    const valor = valido(mercos) ? (numerica ? n(mercos) : texto(mercos)) : null;
    if (objeto === 'COLABORADOR' && valor) {
        // cad_vend.MERCOS_ID é único na base: só grava se nenhum outro colaborador já tem o código
        const [outro] = await consultar(`SELECT CODIGO AS c FROM ${B(banco)}.${tabela} WHERE ${coluna} = :v AND ${chave} <> :r LIMIT 1`, { v: valor, r: n(registro) }, transaction);
        if (outro) return;
    }
    await executar(`UPDATE ${B(banco)}.${tabela} SET ${coluna} = :v WHERE ${chave} = :r`, { v: valor, r: n(registro) }, transaction);
}

module.exports = { OBJETOS, LEGADO, config, contaUnica, calcular, limparCache, codigo, codigos, efetivo, outroComCodigo, registro, gravar, daEmpresa, doDesktop };
