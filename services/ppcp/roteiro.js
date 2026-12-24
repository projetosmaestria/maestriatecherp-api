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

/*
 * Roteiro por produto OU por grupo de produtos (scripts_banco/script_roteiro_grupo.sql):
 *   roteiro do produto: operacoes.COD_PRODUTO > 0 (vale mesmo que GRUPO_ID tenha sobrado com valor);
 *   roteiro do grupo:   operacoes.COD_PRODUTO = 0 e GRUPO_ID > 0, numerado dentro do grupo; padrão em cad_pgru.ROTEIRO_PADRAO.
 * Escolha na OP: o roteiro escolhido na tela (precisa ser do produto ou do grupo do produto) -> padrão do produto
 * (cad_prod.ROTEIRO_PADRAO, se existir entre os roteiros dele) -> menor número do produto -> padrão do grupo ->
 * menor número do grupo -> nenhum. Produto com qualquer roteiro próprio nunca cai no do grupo; grupo inativo continua
 * valendo (só não é oferecido em cadastro novo). O desktop ainda não lê o roteiro do grupo (ajuste em etapa separada).
 */

/** Roteiro escolhido que não vale para o produto (a rota responde 422 com a mensagem). */
class ErroRoteiro extends Error {}

/** Roteiro de grupo disponível nesta base (coluna operacoes.GRUPO_ID e cad_pgru.ROTEIRO_PADRAO do script). */
async function temRoteiroGrupo() {
    const [grupo, padrao] = await Promise.all([
        temColuna('operacoes', 'GRUPO_ID'),
        temColuna(`${bancoEmpresa.banco('publico')}.cad_pgru`, 'ROTEIRO_PADRAO'),
    ]);
    return grupo && padrao;
}

/** O que já se sabe da coluna (chame temRoteiroGrupo() antes); sem ela, as consultas tratam todo roteiro como do produto. */
function grupoNaBase() {
    const cache = colunas();
    const g = cache.get('operacoes.GRUPO_ID');
    const p = cache.get(`${bancoEmpresa.banco('publico')}.cad_pgru.ROTEIRO_PADRAO`);
    return !!(g && g.existe && p && p.existe);
}

/** O que já se sabe de uma coluna, sem consultar o banco (chame temColuna() antes): para montar SQL fora de função async. */
function colunaNaBase(tabela, coluna) {
    const guardado = colunas().get(`${tabela}.${coluna}`);
    return !!(guardado && guardado.existe);
}

/**
 * Escolhe o roteiro entre os aplicáveis (função pura, testada em test/ppcp/roteiro_escolha.test.js).
 * dados: { padraoProduto, grupo: { codigo, nome, ativo, padrao } | null, roteiros: [{ codigo, produto, grupo, numero, setor, ... }] }
 * escolha: { roteiroId } (código do roteiro escolhido na tela) ou { numero } (número do roteiro do produto, legado)
 * opcoes.somenteProduto: ignora o grupo (importador de estrutura grava sempre no roteiro próprio do produto).
 * Devolve o roteiro escolhido com origem ('produto' | 'grupo'), padrao e as alternativas, ou null.
 */
function escolherRoteiro(dados, escolha = {}, opcoes = {}) {
    const grupo = dados.grupo && Number(dados.grupo.codigo) > 0 ? dados.grupo : null;
    const ordenar = (a, b) => Number(a.numero) - Number(b.numero) || Number(a.codigo) - Number(b.codigo);
    const doProduto = (dados.roteiros || []).filter((r) => Number(r.produto) > 0).sort(ordenar);
    const doGrupo = opcoes.somenteProduto || !grupo ? [] : (dados.roteiros || [])
        .filter((r) => Number(r.produto) === 0 && Number(r.grupo) === Number(grupo.codigo)).sort(ordenar);
    const padraoProduto = Number(dados.padraoProduto) || 0;
    const padraoGrupo = grupo ? Number(grupo.padrao) || 0 : 0;

    const marcar = (r, origem) => ({
        ...r, numero: Number(r.numero), roteiro: Number(r.numero), origem,
        padrao: origem === 'produto' ? Number(r.numero) === padraoProduto : Number(r.numero) === padraoGrupo,
        grupo: origem === 'grupo' ? { codigo: Number(grupo.codigo), nome: grupo.nome || '', ativo: grupo.ativo !== 'N' } : null,
    });
    const alternativas = [...doProduto.map((r) => marcar(r, 'produto')), ...doGrupo.map((r) => marcar(r, 'grupo'))];
    const com = (r, motivo) => (r ? { ...r, motivo, alternativas } : null);

    const roteiroId = Number(escolha.roteiroId) || 0;
    if (roteiroId) {
        const r = alternativas.find((a) => Number(a.codigo) === roteiroId);
        if (!r) throw new ErroRoteiro(`O roteiro escolhido (código ${roteiroId}) não é do produto nem do grupo do produto; escolha outro roteiro.`);
        return com(r, 'escolhido');
    }
    const numero = Number(escolha.numero) || 0;
    if (numero) return com(alternativas.find((a) => a.origem === 'produto' && a.numero === numero), 'escolhido');

    const produtos = alternativas.filter((a) => a.origem === 'produto');
    if (produtos.length) return com(produtos.find((a) => a.padrao) || produtos[0], produtos.find((a) => a.padrao) ? 'padrao_produto' : 'menor_produto');
    const grupos = alternativas.filter((a) => a.origem === 'grupo');
    if (grupos.length) return com(grupos.find((a) => a.padrao) || grupos[0], grupos.find((a) => a.padrao) ? 'padrao_grupo' : 'menor_grupo');
    return null;
}

/**
 * Produto, grupo e os roteiros que valem para ele (os próprios e, havendo o script, os do grupo), com o resumo
 * de cada roteiro (setor, etapas e tempo previsto) para a tela escolher.
 */
async function roteirosAplicaveis(produtoId, opcoes = {}) {
    const produto = Number(produtoId) || 0;
    if (!produto) return null;
    const PUBLICO = bancoEmpresa.banco('publico');
    const PRINCIPAL = bancoEmpresa.banco('principal');
    const comGrupo = await temRoteiroGrupo();
    const tx = opcoes.transaction ? { transaction: opcoes.transaction } : {};
    const [p] = await consultar(
        `SELECT p.CODIGO codigo, p.GRUPO grupo, p.ROTEIRO_PADRAO padrao, TRIM(g.NOME) grupo_nome, g.ATIVO grupo_ativo,
                ${comGrupo ? 'g.ROTEIRO_PADRAO' : 'NULL'} grupo_padrao
           FROM ${PUBLICO}.cad_prod p LEFT JOIN ${PUBLICO}.cad_pgru g ON g.CODIGO = p.GRUPO
          WHERE p.CODIGO = :produto`, { produto }, tx);
    const grupo = p && Number(p.grupo) > 0 && comGrupo ? Number(p.grupo) : 0;
    const roteiros = await consultar(
        `SELECT o.CODIGO codigo, o.COD_PRODUTO produto, ${comGrupo ? 'o.GRUPO_ID' : '0'} grupo, o.ROTEIRO numero, o.SETOR setor,
                TRIM(s.NOME) setor_nome,
                (SELECT COUNT(*) FROM itemoperacao i WHERE i.OPERACAO = o.CODIGO) etapas,
                (SELECT COALESCE(SUM(${segundosSql('i.TEMPO_PREV')}), 0) FROM itemoperacao i WHERE i.OPERACAO = o.CODIGO) tempo_seg
           FROM operacoes o
           LEFT JOIN ${PRINCIPAL}.setores s ON s.CODIGO = o.SETOR
          WHERE o.COD_PRODUTO = :produto${grupo ? ' OR (o.COD_PRODUTO = 0 AND o.GRUPO_ID = :grupo)' : ''}
          ORDER BY o.ROTEIRO, o.CODIGO`, { produto, grupo }, tx);
    return {
        produto,
        padraoProduto: p ? p.padrao : null,
        grupo: p && Number(p.grupo) > 0 ? { codigo: Number(p.grupo), nome: p.grupo_nome || '', ativo: p.grupo_ativo, padrao: p.grupo_padrao } : null,
        roteiros: roteiros.map((r) => ({
            codigo: Number(r.codigo), produto: Number(r.produto), grupo: Number(r.grupo), numero: Number(r.numero), setor: r.setor,
            setor_nome: r.setor_nome || '', etapas: Number(r.etapas) || 0, tempo_total: hhmmss(r.tempo_seg),
        })),
    };
}

/**
 * Roteiro (cabeçalho) que vale para o produto, com a origem (do produto ou do grupo) e as alternativas.
 * escolha: número do roteiro do produto (legado) ou { roteiroId, numero }; opcoes.somenteProduto ignora o grupo.
 * Devolve null quando nada vale (produto sem roteiro e grupo sem roteiro); roteiro escolhido que não vale -> ErroRoteiro.
 */
async function roteiroDoProduto(produtoId, escolha = null, opcoes = {}) {
    const dados = await roteirosAplicaveis(produtoId, opcoes);
    if (!dados) return null;
    const pedido = escolha && typeof escolha === 'object' ? escolha : { numero: escolha };
    return escolherRoteiro(dados, pedido, opcoes);
}

/** Roteiro próprio do produto (padrão ou o de menor número), sem olhar o grupo: usado pelo importador de estrutura. */
const roteiroProprio = (produtoId, opcoes = {}) => roteiroDoProduto(produtoId, null, { ...opcoes, somenteProduto: true });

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

/** Dos produtos informados, os que têm algum roteiro (próprio ou, havendo o script, do grupo), numa consulta só. */
async function produtosComRoteiro(codigos, opcoes = {}) {
    const lista = [...new Set((codigos || []).map(Number).filter((c) => c > 0))];
    if (!lista.length) return new Set();
    const grupo = (await temRoteiroGrupo())
        ? ' OR (p.GRUPO > 0 AND EXISTS (SELECT 1 FROM operacoes g WHERE g.COD_PRODUTO = 0 AND g.GRUPO_ID = p.GRUPO))' : '';
    const linhas = await consultar(
        `SELECT p.CODIGO c FROM ${bancoEmpresa.banco('publico')}.cad_prod p
          WHERE p.CODIGO IN (:lista) AND (EXISTS (SELECT 1 FROM operacoes o WHERE o.COD_PRODUTO = p.CODIGO)${grupo})`, { lista }, opcoes);
    return new Set(linhas.map((l) => Number(l.c)));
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
                c.NOME celula, c.TIPO celula_tipo, r.NOME recurso, IF(r.TIPO = 'M', NULLIF(r.COD_TIPO, 0), NULL) cod_maquina,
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

/**
 * Código de barras para gravar na operação. Na fórmula do desktop, as OPs 27, 270 e 2700 têm o mesmo código na mesma
 * etapa, e o apontamento de uma cairia na outra. Se o código já é de outra OP, o número da OP leva os zeros à
 * esquerda ("0002700007006"): nunca repete, porque o da fórmula do desktop não começa com zero.
 * atual = código já gravado na operação: continua o mesmo enquanto for da OP e da etapa e não estiver em outra OP.
 */
async function codigoBarrasLivre(producaoId, etapaId, { transaction, atual } = {}) {
    const doDesktop = codigoBarrasOperacao(producaoId, etapaId);
    const alternativo = String(Number(producaoId) || 0).padStart(6, '0') + String(Number(etapaId) || 0).padStart(7, '0');
    if (alternativo === doDesktop) return doDesktop;
    const gravado = String(atual || '').trim();
    if (gravado === alternativo) return alternativo;
    // OP excluída no desktop deixa a operação sem OP (PRODUCAO nula): o código dela também conta como usado
    const [uso] = await consultar(
        `SELECT EXISTS (SELECT 1 FROM apontamento WHERE COD_BARRAS = :cb AND NOT (PRODUCAO <=> :producao))
             OR EXISTS (SELECT 1 FROM apontamento_detalhe d WHERE d.LIG_ID_OPERACAO = :cb
                         AND NOT EXISTS (SELECT 1 FROM apontamento a WHERE a.COD_BARRAS = :cb AND a.PRODUCAO = :producao)) usado`,
        { cb: doDesktop, producao: Number(producaoId) || 0 }, transaction ? { transaction } : {});
    return Number(uso && uso.usado) ? alternativo : doDesktop;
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

module.exports = {
    temColuna, colunaNaBase, temTipoFerramenta, tipoFerramentaSql, soAtivos, roteiroDoProduto, roteiroProprio, roteirosAplicaveis, produtosComRoteiro, escolherRoteiro, ErroRoteiro,
    temRoteiroGrupo, grupoNaBase, etapasDoRoteiro, codigoBarrasOperacao, codigoBarrasLivre, segundos, hhmmss, segundosSql,
};
