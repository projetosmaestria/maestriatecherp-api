const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Regras do roteiro de produção (operacoes + itemoperacao, banco _producao) usadas fora do cadastro:
 * geração de OP (controllers/auxiliares/ordem_producao.js), árvore e importador de estrutura
 * (controllers/auxiliares/import_estrutura.js) e o próprio cadastro (controllers/ppcp/roteiro.js).
 *
 * Como o desktop escolhe o roteiro de um produto:
 *   - Cadastro de produção (CadProducao.pas): lista os roteiros do produto (SELECT * FROM operacoes WHERE COD_PRODUTO)
 *     e usa o escolhido pelo usuário, sugerindo o primeiro; as etapas vêm por COD_PRODUTO + ROTEIRO, sem olhar o setor.
 *   - Lote de produção (u_cadastroLoteProducao.pas): roteiro = cad_prod.ROTEIRO_PADRAO (ou 1).
 * O SETOR do roteiro é o setor de onde sai o estoque das operações; não serve para escolher o roteiro.
 */

const consultar = (sql, replacements, opcoes = {}) => dbProducao.query(sql, { replacements, type: QueryTypes.SELECT, ...opcoes });

/**
 * Roteiro (cabeçalho) que vale para o produto: o número pedido; senão o roteiro padrão do produto
 * (cad_prod.ROTEIRO_PADRAO), quando existe; senão o de menor número. Devolve null quando o produto não tem roteiro.
 */
async function roteiroDoProduto(produtoId, numeroRoteiro = null, opcoes = {}) {
    const produto = Number(produtoId) || 0;
    if (!produto) return null;
    const pedido = Number(numeroRoteiro) || 0;
    const PUBLICO = bancoEmpresa.banco('publico');
    const linhas = await consultar(
        `SELECT o.CODIGO codigo, o.COD_PRODUTO produto, o.ROTEIRO roteiro, o.SETOR setor,
                (SELECT p.ROTEIRO_PADRAO FROM ${PUBLICO}.cad_prod p WHERE p.CODIGO = o.COD_PRODUTO) roteiro_padrao
           FROM operacoes o
          WHERE o.COD_PRODUTO = :produto
          ORDER BY o.ROTEIRO, o.CODIGO`, { produto }, opcoes);
    if (!linhas.length) return null;
    if (pedido) return linhas.find((l) => Number(l.roteiro) === pedido) || null;
    const padrao = Number(linhas[0].roteiro_padrao) || 0;
    return (padrao && linhas.find((l) => Number(l.roteiro) === padrao)) || linhas[0];
}

// Colunas que podem ainda não existir na base do cliente (scripts pendentes): conferidas a cada 5 minutos por empresa
const colunas = bancoEmpresa.porEmpresa(() => new Map());
async function temColuna(tabela, coluna) {
    const cache = colunas();
    const chave = `${tabela}.${coluna}`;
    const guardado = cache.get(chave);
    if (guardado && Date.now() - guardado.em < 300000) return guardado.existe;
    let existe = false;
    try {
        existe = (await dbProducao.query(`SHOW COLUMNS FROM ${tabela} LIKE :coluna`, { replacements: { coluna }, type: QueryTypes.SELECT })).length > 0;
    } catch (e) {
        // Não guarda no cache: uma falha de consulta não pode virar "coluna inexistente" por 5 minutos.
        console.error(`[temColuna] Falha ao conferir ${tabela}.${coluna}:`, e && e.message);
        return false;
    }
    if (!existe) console.warn(`[temColuna] Coluna ${tabela}.${coluna} não encontrada no banco desta empresa.`);
    cache.set(chave, { existe, em: Date.now() });
    return existe;
}

/*
 * Ferramenta OU conjunto na etapa. O desktop (u_cadastroroteirooperacoes.pas, combo "Ferramenta/Conjunto") grava o
 * código dos dois no mesmo campo itemoperacao.FERRAMENTA, sem marcar qual é, e todas as leituras (cadastro de produção,
 * lote, consultas) tratam o código como ferramenta. A web guarda o tipo em FERRAMENTA_TIPO ('F' ferramenta,
 * 'C' conjunto), criado por scripts_banco/script_roteiro_ferramenta_conjunto.sql; sem a coluna, só ferramenta.
 */
const temTipoFerramenta = () => temColuna('itemoperacao', 'FERRAMENTA_TIPO');

/** Expressão do tipo da ferramenta (alias da etapa) com o que já se sabe da coluna (chame temTipoFerramenta() antes). */
function tipoFerramentaSql(alias = 'i') {
    const g = colunas().get('itemoperacao.FERRAMENTA_TIPO');
    return g && g.existe ? `COALESCE(${alias}.FERRAMENTA_TIPO, 'F')` : "'F'";
}

/** Filtro "só ativos" de um cadastro auxiliar quando ele já tem a coluna ATIVO (S/N). */
async function soAtivos(tabela, alias) {
    return (await temColuna(tabela, 'ATIVO')) ? ` AND COALESCE(${alias}.ATIVO, 'S') <> 'N'` : '';
}

/** Etapas do roteiro na ordem de execução (SEQUENCIA, como o desktop), com os nomes de célula, recurso e ferramenta/conjunto. */
async function etapasDoRoteiro(operacaoId, opcoes = {}) {
    const PUBLICO = bancoEmpresa.banco('publico');
    const tipo = (await temTipoFerramenta()) ? "COALESCE(i.FERRAMENTA_TIPO, 'F')" : "'F'";
    return consultar(
        `SELECT i.CODIGO codigo, i.OPERACAO operacao, i.SEQUENCIA sequencia, i.DESCRICAO descricao,
                i.TEMPO_PREV tempo_prev, i.SETUP setup, i.LOTE_PADRAO lote_padrao, i.TEMPO_PADRAO tempo_padrao,
                i.COD_CELULA_TER cod_celula_ter, i.CEL_TER cel_ter, i.COD_RECURSO cod_recurso, i.FERRAMENTA ferramenta,
                ${tipo} ferramenta_tipo,
                i.TIPO_LINHA tipo_linha, i.LINHA_PRODUCAO linha_producao, i.SOBREPOSICAO sobreposicao, i.TEMPO_SOBRE tempo_sobre,
                i.MODELO_LOTE modelo_lote,
                c.NOME celula, c.TIPO celula_tipo, r.NOME recurso, r.COD_TIPO cod_maquina,
                IF(${tipo} = 'C', (SELECT TRIM(cj.DESCRICAO) FROM conjunto cj WHERE cj.CODIGO = i.FERRAMENTA),
                   (SELECT TRIM(p.DESCRICAO) FROM ${PUBLICO}.cad_prod p WHERE p.CODIGO = f.PRODUTO)) ferramenta_nome,
                IF(${tipo} = 'C', (SELECT TRIM(cj.REF_CONJUNTO) FROM conjunto cj WHERE cj.CODIGO = i.FERRAMENTA), f.REFERENCIA) ferramenta_referencia
           FROM itemoperacao i
           LEFT JOIN celulas_trab c ON c.CODIGO = i.COD_CELULA_TER
           LEFT JOIN recursos r ON r.CODIGO = i.COD_RECURSO
           LEFT JOIN ferramentas f ON f.CODIGO = i.FERRAMENTA AND i.FERRAMENTA > 0
          WHERE i.OPERACAO = :operacao
          ORDER BY i.SEQUENCIA, i.CODIGO`, { operacao: Number(operacaoId) || 0 }, opcoes);
}

/**
 * Código de barras da operação da OP, igual a GerarCodBarrasOperacao do desktop (CadProducao.pas / FuncoesPCP.pas):
 * PreencheZero(OP, 6, 2) completa com zeros À DIREITA até 6 dígitos e PreencheZero(etapa, 7, 1) com zeros à esquerda
 * até 7. Ex.: OP 1264, etapa 7006 -> "1264000007006". É o valor de apontamento.COD_BARRAS, operacao_producao.COD_BARRAS
 * e de LIG_ID_OPERACAO em apontamento_detalhe / apontamento_entrada / apontamento_parada.
 */
function codigoBarrasOperacao(producaoId, etapaId) {
    const op = String(Number(producaoId) || 0);
    const etapa = String(Number(etapaId) || 0);
    return op.padEnd(6, '0') + etapa.padStart(7, '0');
}

/** Tempo "hhh:mm:ss" (ou "hh:mm") em segundos; vazio ou inválido = 0. */
function segundos(tempo) {
    const partes = String(tempo || '').trim().split(':');
    if (partes.length < 2 || partes.some((p) => !/^\d+$/.test(p))) return 0;
    const [h, m, s] = partes.map(Number);
    return h * 3600 + m * 60 + (s || 0);
}

/** Segundos em "hh:mm:ss" (horas com 2 dígitos ou mais). */
function hhmmss(total) {
    const t = Math.max(Math.round(Number(total) || 0), 0);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(Math.floor(t / 3600))}:${p(Math.floor((t % 3600) / 60))}:${p(t % 60)}`;
}

/** Expressão SQL que converte o tempo gravado em texto ("0000:25:00", "00:25:00") em segundos. */
const segundosSql = (coluna) => `(CAST(SUBSTRING_INDEX(${coluna}, ':', 1) AS UNSIGNED) * 3600 + CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(${coluna}, ':', 2), ':', -1) AS UNSIGNED) * 60 + CAST(IF(LENGTH(${coluna}) - LENGTH(REPLACE(${coluna}, ':', '')) >= 2, SUBSTRING_INDEX(${coluna}, ':', -1), '0') AS UNSIGNED))`;

module.exports = { temColuna, temTipoFerramenta, tipoFerramentaSql, soAtivos, roteiroDoProduto, etapasDoRoteiro, codigoBarrasOperacao, segundos, hhmmss, segundosSql };
