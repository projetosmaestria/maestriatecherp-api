const Op = require('sequelize').Op;
const Transacao = require('../../models/geral/transacoes');
const helper = require('../../utils/helper.util');
const TransacaoVendedor = require('../../models/auxiliares/transacao_vendedor');
const Serie = require('../../models/geral/series');
const RegraCFOP = require('../../models/geral/regra_cfop');
const PlanoFinanc = require('../../models/financeiro/plano_financeiro');
const Setor = require('../../models/compra/setor');
const CentroCusto = require('../../models/financeiro/centro_custo');
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const Sequelize = require('sequelize');
const filiais = require('../../utils/filiais_usuario');
const listagem = require('../../utils/listagem_cadastro');
const filtrosTransacao = require('./transacoes_filtros');
const duplicacao = require('../../services/geral/transacao_duplicar');
const relacoes = require('../../services/geral/transacao_relacoes');
const regras = require('../../utils/transacao_regras');
const modulos = require('../../utils/modulos_cliente');

// Cadastros > Colaboradores > Configurar Permissões > Cadastros > 035 - Transações
const PERMISSAO_NOVO = '035.02';
const PERMISSAO_ALTERAR = '035.03';
const PERMISSAO_EXCLUIR = '035.04';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 035 - Transações';

// Cadastro completo (utils/transacao_regras.js: catálogo dos campos e regras por tipo do desktop)
const TIPOS = regras.TIPOS;
const ORDENACOES = { codigo: 'codigo', nome: 'nome', natureza: 'natureza', tipo: 'tipo', ent_sai: 'ent_sai', cli_for: 'cli_for', filial: 'filial', ativa: 'ativa' };
const LOG = {
    tabela: 'transacoes',
    entidade: 'Transação',
    rotulos: { filial: 'Filial', codigo: 'Código', ...regras.ROTULOS, ...relacoes.ROTULOS },
};

// Onde a transação (filial + código) é usada; conferido antes de excluir
const USOS = [
    { nome: 'notas fiscais', sql: 'SELECT (SELECT COUNT(*) FROM cad_nf WHERE FILIAL = :filial AND TRANSACAO = :codigo) + (SELECT COUNT(*) FROM cad_nf_espelho WHERE FILIAL = :filial AND TRANSACAO = :codigo) qtd' },
    { nome: 'orçamentos e pedidos', sql: 'SELECT COUNT(*) qtd FROM cad_orca WHERE FILIAL = :filial AND TRANSACAO = :codigo' },
    { nome: 'MDF-e', sql: 'SELECT COUNT(*) qtd FROM cad_mdfe WHERE filial = :filial AND transacao = :codigo' },
    { nome: 'ordens de faturamento', sql: 'SELECT (SELECT COUNT(*) FROM ordens_fatur WHERE FILIAL = :filial AND TRANSACAO = :codigo) + (SELECT COUNT(*) FROM ordem_faturamento_nota_fiscal WHERE FILIAL = :filial AND TRANSACAO = :codigo) qtd' },
    { nome: 'PDV', sql: 'SELECT (SELECT COUNT(*) FROM config_pdv WHERE FILIAL = :filial AND TRANSACAO = :codigo) + (SELECT COUNT(*) FROM venda_aberta WHERE EMPRESA_ID = :filial AND TRANSACAO_ID = :codigo) qtd' },
    { nome: 'pré-notas de serviço', sql: 'SELECT COUNT(*) qtd FROM prenota_servico WHERE TRANSACAO = :codigo' },
    { nome: 'integrações', sql: 'SELECT (SELECT COUNT(*) FROM faturamento_pedido_vtex WHERE EMPRESA_ID = :filial AND TRANSACAO_ID = :codigo) + (SELECT COUNT(*) FROM faturamento_pedido_plug4market WHERE EMPRESA_ID = :filial AND TRANSACAO_ID = :codigo) + (SELECT COUNT(*) FROM faturamento_pedido_demander WHERE EMPRESA_ID = :filial AND TRANSACAO_ID = :codigo) + (SELECT COUNT(*) FROM faturamento_pedido_estoca WHERE EMPRESA_ID = :filial AND TRANSACAO_ID = :codigo) qtd' },
    { nome: 'SPED fiscal', sql: 'SELECT COUNT(*) qtd FROM sped_fiscal_creditos WHERE FILIAL = :filial AND ID_TRANSACAO = :codigo' },
];

function semPermissao(res, acao, funcao) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao} transações.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
    });
}

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

const PUB = () => bancoEmpresa.banco('publico');
const naoExiste = (erro) => /ER_NO_SUCH_TABLE|ER_BAD_FIELD_ERROR/.test(erro && erro.original ? erro.original.code : '');

/** Linha completa da transação (colunas como no banco). */
async function linhaPorId(id, transaction) {
    const [linha] = await principal.query('SELECT * FROM transacoes WHERE ID = :id', { replacements: { id: Number(id) || 0 }, type: QueryTypes.SELECT, transaction });
    return linha || null;
}

const paraLog = (linha) => regras.paraLog(linha);

/*
 * O que as regras precisam saber da empresa e do sistema: regime tributário da empresa da transação (itens do custo
 * médio), o parâmetro do sistema "Faturamento automático de pedidos" e se o cliente tem o módulo Editora.
 */
async function contextoDaFilial(filial) {
    const contexto = { regime: 'N', faturarAutomatico: 'N', editora: false, notaDebito: false, notaCredito: false };
    try {
        const [e] = await consultar('SELECT REGIME_TRIBUT regime FROM empresas WHERE FILIAL = :filial', { filial });
        if (e && e.regime) contexto.regime = String(e.regime);
    } catch (erro) { if (!naoExiste(erro)) throw erro; }
    try {
        const [p] = await consultar('SELECT FATURAR_AUTOMATICO valor FROM parametros LIMIT 1', {});
        if (p && p.valor === 'S') contexto.faturarAutomatico = 'S';
    } catch (erro) { if (!naoExiste(erro)) throw erro; }
    try {
        contexto.editora = await modulos.ativo('editora');
    } catch (erro) { contexto.editora = false; }
    // Notas de débito e de crédito: os tipos que as colunas transacoes.TIPO_NOTA_DEBITO / TIPO_NOTA_CREDITO da base aceitam (sem a coluna, false)
    try {
        const { debito, credito } = await require('../../services/geral/transacao_nota_debito_credito').tiposDaBase();
        contexto.notaDebito = debito || false;
        contexto.notaCredito = credito || false;
    } catch (erro) { /* ficam false */ }
    return contexto;
}

/*
 * Vínculos conferidos no banco (422 com a lista): só os que mudaram em relação à linha anterior (o que já estava
 * gravado não trava a alteração de outro campo). As regras de CFOP precisam ser da mesma entrada/saída da transação.
 */
const VINCULOS = {
    CENTRO_CUSTO: { sql: "SELECT COUNT(*) qtd FROM plano_financeiro WHERE CODIGO = :v AND TIPO = 'O' AND ATIVO <> 'N'", texto: 'Plano de contas não encontrado (escolha uma conta analítica ativa)' },
    DEPART: { sql: 'SELECT COUNT(*) qtd FROM centro_custo WHERE CODIGO = :v', texto: 'Centro de custo não encontrado' },
    SETOR: { sql: "SELECT COUNT(*) qtd FROM setores WHERE CODIGO = :v AND COALESCE(ATIVO, 'S') <> 'N'", texto: 'Setor não encontrado ou inativo' },
    CLASS_FISCAL: { sql: () => `SELECT COUNT(*) qtd FROM ${PUB()}.class_fiscal WHERE CODIGO = :v`, texto: 'Classificação fiscal não encontrada' },
    TAB_PRECOS: { sql: () => `SELECT COUNT(*) qtd FROM ${PUB()}.tab_precos WHERE CODIGO = :v AND COALESCE(ATIVO, 'S') <> 'N'`, texto: 'Tabela de preços não encontrada ou inativa' },
    PROJETO_ID: { sql: () => `SELECT COUNT(*) qtd FROM ${PUB()}.projeto WHERE ID_PROJETO = :v`, texto: 'Projeto não encontrado' },
    ATIVIDADE_ID: { sql: () => `SELECT COUNT(*) qtd FROM ${PUB()}.projeto_atividades WHERE ID_ATIVIDADE = :v AND LIG_ID_PROJETO = :projeto`, texto: 'Atividade não encontrada no projeto escolhido' },
    TRANS_PERMUTA: { sql: "SELECT COUNT(*) qtd FROM transacoes WHERE CODIGO = :v AND FILIAL = :filial AND TIPO = 'V'", texto: 'Transação de venda da permuta não encontrada na empresa' },
    FILIAL_DESTINO: { sql: 'SELECT COUNT(*) qtd FROM empresas WHERE FILIAL = :v', texto: 'Empresa destino não encontrada' },
    TRANS_DESTINO: { sql: "SELECT COUNT(*) qtd FROM transacoes WHERE CODIGO = :v AND FILIAL = :destino AND ((ENT_SAI = 'E' AND TIPO = 'T') OR (ENT_SAI = 'S' AND TIPO = 'V'))", texto: 'Transação de entrada não encontrada na empresa destino (transferência de entrada ou venda)' },
    FORNEC_ORIGEM: { sql: () => `SELECT COUNT(*) qtd FROM ${PUB()}.cad_forn WHERE CODIGO = :v`, texto: 'Fornecedor (empresa origem) não encontrado' },
};
[1, 2, 3, 4, 5].forEach((n) => { VINCULOS[`SERIE${n}`] = { sql: 'SELECT COUNT(*) qtd FROM series WHERE CODIGO = :v AND FILIAL = :filial', texto: `Série ${n} não encontrada na empresa da transação` }; });
[1, 2, 3, 4, 5, 6, 7, 8].forEach((n) => { VINCULOS[`CFOP0${n}`] = { sql: () => `SELECT COUNT(*) qtd FROM ${PUB()}.regras_cfop WHERE CODIGO = :v AND ENT_SAI = :entSai`, texto: `Regra de CFOP ${n} não encontrada ou de outra entrada/saída` }; });

async function conferirVinculos(registro, anterior, filial) {
    const mudou = new Set(regras.alteradas(anterior, registro));
    if (mudou.has('ENT_SAI')) [1, 2, 3, 4, 5, 6, 7, 8].forEach((n) => mudou.add(`CFOP0${n}`));
    if (mudou.has('FILIAL_DESTINO')) mudou.add('TRANS_DESTINO');
    if (mudou.has('PROJETO_ID')) mudou.add('ATIVIDADE_ID');
    const problemas = [];
    if (Number(registro.ATIVIDADE_ID) > 0 && !(Number(registro.PROJETO_ID) > 0)) problemas.push('Escolha o projeto da atividade');
    for (const [coluna, v] of Object.entries(VINCULOS)) {
        const valor = Number(registro[coluna]) || 0;
        if (!valor || !mudou.has(coluna)) continue;
        const sql = typeof v.sql === 'function' ? v.sql() : v.sql;
        const [linha] = await consultar(sql, { v: valor, filial, entSai: registro.ENT_SAI, destino: Number(registro.FILIAL_DESTINO) || 0, projeto: Number(registro.PROJETO_ID) || 0 });
        if (!linha || !Number(linha.qtd)) problemas.push(`${v.texto} (código ${valor})`);
    }
    // Faturar automático: a série 1 precisa ter numeração automática (desktop: NUM_AUTO = 0)
    if (registro.FATURAR_AUTOMATICO === 'S' && Number(registro.SERIE1) > 0) {
        const [serie] = await consultar('SELECT NUM_AUTO num FROM series WHERE CODIGO = :v AND FILIAL = :filial', { v: Number(registro.SERIE1), filial });
        if (serie && String(serie.num) !== '0') problemas.push('Com "Faturar automático", a série 1 precisa ter numeração automática');
    }
    // Nome único na empresa, sem diferenciar maiúsculas de minúsculas (como o desktop, que confere o nome na empresa)
    if (mudou.has('NOME')) {
        const [repetida] = await consultar('SELECT CODIGO codigo FROM transacoes WHERE FILIAL = :filial AND LOWER(TRIM(NOME)) = LOWER(:nome) AND ID <> :id LIMIT 1',
            { filial, nome: String(registro.NOME || '').trim(), id: Number(registro.ID) || 0 });
        if (repetida) problemas.push(`Já existe a transação ${repetida.codigo} com este nome nesta empresa`);
    }
    return problemas;
}

/** Grava as colunas do catálogo que mudaram (as demais colunas da linha ficam como estão). */
async function gravarColunas(id, registro, colunas, transaction) {
    if (!colunas.length) return;
    const replacements = { id };
    const sets = colunas.map((c, i) => { replacements[`v${i}`] = registro[c]; return `\`${c}\` = :v${i}`; });
    await principal.query(`UPDATE transacoes SET ${sets.join(', ')} WHERE ID = :id`, { replacements, transaction });
}

/*
 * Junta o corpo, aplica as regras, confere os vínculos e as listas da transação (CFOP relacional e grupos de serviço,
 * services/geral/transacao_relacoes.js). Devolve { registro, colunas, listas, problemas }.
 */
async function prepararGravacao(anterior, corpo, filial) {
    const contexto = await contextoDaFilial(filial);
    const { registro, problemas } = regras.montar(anterior, corpo, contexto);
    if (!problemas.length) problemas.push(...await conferirVinculos(registro, anterior, filial));
    const listas = await relacoes.preparar(registro, corpo);
    problemas.push(...listas.problemas);
    return { registro, colunas: regras.alteradas(anterior, registro), listas, problemas, contexto };
}

/** Dados do histórico: colunas do catálogo + CFOP relacional e grupos de serviço (textos legíveis). */
async function dadosLog(linha, transaction) {
    if (!linha) return null;
    return { ...paraLog(linha), ...(await relacoes.paraLog(linha.FILIAL, linha.CODIGO, transaction)) };
}

const responder422 = (res, problemas) => res.status(422).json({ message: problemas.join('; '), erros: problemas });

async function transacaoPorId(id) {
    return Transacao.findOne({ where: { id: Number(helper.verificarDecodificarPk(id)) || 0 } });
}

// Transação de empresa não liberada ao usuário (Colaboradores > Liberação de filial): como se não existisse
async function transacaoVisivel(req, id) {
    const t = await transacaoPorId(id);
    return t && (await filiais.liberada(req, t.filial)) ? t : null;
}

// Nome da transação da cópia: o informado ou o da original (como o desktop); até 50 caracteres
function nomeDaCopia(body, origem) {
    if (body.nome === undefined || body.nome === null) return { nome: origem.nome };
    const nome = String(body.nome).trim();
    if (!nome) return { problema: 'Informe o nome da nova transação' };
    if (nome.length > 50) return { problema: 'O nome deve ter até 50 caracteres' };
    return { nome };
}

module.exports.index = async function (req, res) {
    try {
        // Parâmetros de paginação
        const offset = typeof req.query.offset === 'undefined' ? 0 : parseInt(req.query.offset);
        const limit = typeof req.query.limit === 'undefined' ? 100 : parseInt(req.query.limit);

        // Parâmetros de ordenação
        // Ordenação só por campos conhecidos (o modal da nota de entrada não envia ordem)
        let campo = "codigo";
        let ordem = "desc";
        if (typeof req.query.ordem !== 'undefined') {
            try {
                const req_ordem = JSON.parse(req.query.ordem);
                if (req_ordem[0] && ORDENACOES[req_ordem[0].campo]) campo = ORDENACOES[req_ordem[0].campo];
                if (req_ordem[0] && String(req_ordem[0].ordem).toLowerCase() === 'asc') ordem = 'asc';
            } catch (e) { /* ordem inválida: usa a padrão */ }
        }

        // Construção dos filtros
        const where = [];
        
        // Filtro por filial, só entre as empresas liberadas para o usuário (utils/filiais_usuario.js)
        const filiaisPermitidas = await require('../../utils/filiais_usuario').permitidas(req);
        if (filiaisPermitidas !== null) where.push({ filial: { [Op.in]: filiaisPermitidas.length ? filiaisPermitidas : [-1] } });
        if (typeof req.query.filial !== 'undefined' && req.query.filial !== '') {
            where.push({ filial: req.query.filial });
        }

        // Filtro por texto
        if (typeof req.query.texto !== 'undefined' && req.query.texto !== '') {
            const txt = req.query.texto;
            if (['"', ',', '.', '+', '-', '*'].includes(txt.substring(txt.length - 1)) && !isNaN(parseInt(txt))) {
                where.push({ [Op.and]: { codigo: helper.verificarDecodificarPk(txt.substring(0, txt.length - 1)) } });
            } else {
                const busca = [{ nome: { [Op.like]: `%${txt}%` } }, { natureza: { [Op.like]: `%${txt}%` } }];
                if (/^\d+$/.test(txt)) busca.push({ codigo: Number(txt) });
                where.push({ [Op.or]: busca });
            }
        }

        // Filtro por data
        if ((typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial !== '') || 
            (typeof req.query.data_final !== 'undefined' && req.query.data_final !== '')) {
            if (typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial !== '') {
                where.push({ data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } });
            }
            if (typeof req.query.data_final !== 'undefined' && req.query.data_final !== '') {
                where.push({ data_cadastro: { [Op.lte]: `${req.query.data_final}` } });
            }
        }

        if (TIPOS[req.query.tipo]) where.push({ tipo: req.query.tipo });
        if (['S', 'N'].includes(req.query.ativa)) where.push({ ativa: req.query.ativa });
        if (['C', 'F'].includes(req.query.cli_for)) where.push({ cli_for: req.query.cli_for });

        if (typeof req.query.ent_sai !== 'undefined' && req.query.ent_sai !== '') {
            where.push({ [Op.and]: { ent_sai: req.query.ent_sai } });
        }

        if (req.supervisor == "N" && (typeof req.query.filial !== 'undefined' && req.query.filial !== '')) {
            let transacaoVend = await TransacaoVendedor.findAll({ where: { vendedor: req.userId, empresa: req.query.filial } })

            let ids = []
            for (let i = 0; i < transacaoVend.length; i++) {
                ids.push(transacaoVend[i].dataValues.cod_transacao)
            }

            if (ids.length > 0) {
                where.push({ [Op.and]: { codigo: { [Op.in]: ids } } })
            }
        }

        // Filtro avançado: só campos do catálogo (transacoes_filtros.js), valores escapados
        try {
            const avancado = await listagem.condicaoAvancada(req.query, filtrosTransacao, req, (v) => principal.escape(v));
            if (avancado) where.push(avancado);
        } catch (erro) {
            if (listagem.respondeuFiltroInvalido(erro, res)) return;
            throw erro;
        }

        // Combinação dos filtros
        const finalWhere = where.length > 0 ? { [Op.and]: where } : {};
        if (req.query.somente_total === '1') return res.json({ total: await Transacao.count({ where: finalWhere }) });

        // Colunas escolhidas na grid que não são campos da tabela entram como col_<chave>
        const catalogoColunas = await filtrosTransacao.colunasDaBase(req);
        const extras = listagem.colunasExtras(catalogoColunas, req.query.colunas);
        if (extras.length) {
            try {
                const pedida = JSON.parse(req.query.ordem || '[]')[0];
                if (pedida && extras.includes(pedida.campo)) campo = Sequelize.literal(`\`col_${pedida.campo}\``);
            } catch (e) { /* ordem inválida: usa a padrão */ }
        }

        // Configuração das associações
        const includeSeries = [1, 2, 3, 4, 5].map(num => ({
            model: Serie,
            as: `Serie${num}`,
            attributes: ['codigo', 'nome'],
            required: false
        }));

        const queryOptions = {
            where: finalWhere,
            order: [[campo, ordem], ['filial', 'asc'], ['codigo', 'asc']]
        };
        if (extras.length) queryOptions.attributes = { include: listagem.atributosExtras(catalogoColunas, extras) };

        if (limit !== -1) {
            queryOptions.offset = offset;
            queryOptions.limit = limit;
        }

        const transacoes = await Transacao.findAll(queryOptions);
        const transacao_count = await Transacao.count({ where: finalWhere });

        if (transacoes.length > 0) {
            for (let i = 0; i < transacoes.length; i++) {
                if (transacoes[i].centro_custo) {
                    let centro_custo = await PlanoFinanc.findOne({ where: { codigo: transacoes[i].centro_custo } });
                    if (centro_custo) {
                        transacoes[i].dataValues.centro_custo = centro_custo.dataValues;
                    }
                }
                if (transacoes[i].setor) {
                    let setor = await Setor.findOne({ where: { codigo: transacoes[i].setor } });
                    if (setor) {
                        transacoes[i].dataValues.setor = setor.dataValues;
                    }
                }
                if (transacoes[i].depart) {
                    let depart = await CentroCusto.findOne({ where: { codigo: transacoes[i].depart } });
                    if (depart) {
                        transacoes[i].dataValues.depart = depart.dataValues;
                    }
                }
            }
        }

        // Nome da empresa pelo parâmetro EXIBIR_NOME_FILIAL (como a consulta do desktop)
        const nomes = await filtrosTransacao.nomesEmpresas(transacoes.map((t) => t.filial));
        transacoes.forEach((t) => { t.dataValues.empresa_nome = nomes[Number(t.filial)] || `Empresa ${t.filial}`; });

        res.json({ 
            success: true,
            total: transacao_count, 
            data: transacoes 
        });

    } catch (error) {
        console.error('Erro no controller de transações:', error);
        res.status(500).json({ 
            success: false,
            message: 'Erro ao buscar transações',
            error: error.message 
        });
    }
};

/** Texto de cada vínculo da transação para a tela ("código - nome"), no mesmo formato das buscas. */
async function textosVinculos(linha) {
    const um = async (sql, v, extra = {}) => {
        if (!(Number(v) > 0)) return null;
        try {
            const [l] = await consultar(sql, { v: Number(v), filial: linha.FILIAL, ...extra });
            return l ? { codigo: Number(v), texto: l.texto } : { codigo: Number(v), texto: `${v} - não encontrado` };
        } catch (erro) {
            if (naoExiste(erro)) return { codigo: Number(v), texto: String(v) };
            throw erro;
        }
    };
    const v = {
        centro_custo: await um("SELECT CONCAT(CODIGO, ' - ', NOME) texto FROM plano_financeiro WHERE CODIGO = :v", linha.CENTRO_CUSTO),
        depart: await um("SELECT CONCAT(CODIGO, ' - ', NOME) texto FROM centro_custo WHERE CODIGO = :v", linha.DEPART),
        projeto_id: await um(`SELECT CONCAT(ID_PROJETO, ' - ', DESCRICAO) texto FROM ${PUB()}.projeto WHERE ID_PROJETO = :v`, linha.PROJETO_ID),
        atividade_id: await um(`SELECT CONCAT(ID_ATIVIDADE, ' - ', DESCRICAO) texto FROM ${PUB()}.projeto_atividades WHERE ID_ATIVIDADE = :v`, linha.ATIVIDADE_ID),
        class_fiscal: await um(`SELECT CONCAT(NCM, ' - ', TRIM(SUBSTRING_INDEX(DESCRICAO, ';', -1))) texto FROM ${PUB()}.class_fiscal WHERE CODIGO = :v`, linha.CLASS_FISCAL),
        tab_precos: await um(`SELECT CONCAT(CODIGO, ' - ', DESCRICAO) texto FROM ${PUB()}.tab_precos WHERE CODIGO = :v`, linha.TAB_PRECOS),
        trans_permuta: await um("SELECT CONCAT(CODIGO, ' - ', NOME) texto FROM transacoes WHERE CODIGO = :v AND FILIAL = :filial", linha.TRANS_PERMUTA),
        trans_destino: await um("SELECT CONCAT(CODIGO, ' - ', NOME) texto FROM transacoes WHERE CODIGO = :v AND FILIAL = :destino", linha.TRANS_DESTINO, { destino: Number(linha.FILIAL_DESTINO) || 0 }),
        fornec_origem: await um(`SELECT CONCAT(CODIGO, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) texto FROM ${PUB()}.cad_forn WHERE CODIGO = :v`, linha.FORNEC_ORIGEM),
    };
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) {
        v[`cfop0${n}`] = await um(`SELECT CONCAT(CFOP, ' - ', DESCRICAO) texto FROM ${PUB()}.regras_cfop WHERE CODIGO = :v`, linha[`CFOP0${n}`]);
    }
    return v;
}

/*
 * GET /transacoes/:id — leitura pelo ID (o código se repete entre filiais): todas as colunas (em minúsculas), os textos
 * dos vínculos, o contexto das regras (regime da empresa, parâmetro de faturamento automático, módulo Editora) e
 * quantas notas já usam a transação (aviso ao editar).
 */
module.exports.read = async function (req, res) {
    try {
        const transacao = await transacaoVisivel(req, req.params.id);
        if (!transacao) return res.status(404).json({ success: false, message: 'Transação não encontrada.' });

        const linha = (await linhaPorId(transacao.id)) || {};
        const t = { ...Object.fromEntries(Object.entries(linha).map(([k, v]) => [k.toLowerCase(), v])), ...transacao.get({ plain: true }) };
        const um = async (sql, codigo) => (codigo ? (await consultar(sql, { codigo, filial: t.filial }))[0] || null : null);
        t.filial_dados = await um('SELECT FILIAL codigo, RAZAO_SOCIAL razao_social, NOME_FANTASIA nome_fantasia, NOME_REDUZ nome_reduz, CIDADE cidade FROM empresas WHERE FILIAL = :codigo', t.filial);
        t.plano_contas = await um(`SELECT CODIGO codigo, NOME nome FROM plano_financeiro WHERE CODIGO = :codigo`, t.centro_custo);
        t.centro_custo_dados = await um(`SELECT CODIGO codigo, NOME nome FROM centro_custo WHERE CODIGO = :codigo`, t.depart);
        t.setor_dados = await um(`SELECT CODIGO codigo, NOME nome FROM setores WHERE CODIGO = :codigo`, t.setor);
        t.series = [];
        for (const n of [1, 2, 3, 4, 5]) {
            const s = await um('SELECT CODIGO codigo, NOME nome FROM series WHERE CODIGO = :codigo AND FILIAL = :filial', t[`serie${n}`]);
            if (s) t.series.push({ ordem: n, ...s });
        }
        if (linha.ID) {
            t.vinculos = await textosVinculos(linha);
            const contexto = await contextoDaFilial(linha.FILIAL);
            t.contexto = { regime: contexto.regime, faturar_automatico: contexto.faturarAutomatico, editora: contexto.editora, nota_debito: !!contexto.notaDebito, nota_credito: !!contexto.notaCredito };
            const [uso] = await consultar('SELECT COUNT(*) qtd FROM cad_nf WHERE FILIAL = :filial AND TRANSACAO = :codigo', { filial: linha.FILIAL, codigo: linha.CODIGO });
            t.uso_faturamento = Number(uso && uso.qtd) || 0;
            // CFOP relacional (com os conflitos e as relações sem regra) e grupos de serviço aceitos
            Object.assign(t, await relacoes.detalhar(linha));
        }
        res.json(t);
    } catch (erro) {
        console.log(erro);
        res.status(500).json({ success: false, message: erro.message || 'Erro ao consultar a transação.' });
    }
};

/**
 * GET /transacoes/campos?filial= — catálogo do formulário (seções, campos com rótulo, ajuda e opções, os só de
 * consulta) e o contexto das regras da empresa; com o módulo Editora vêm também os campos de editora.
 */
module.exports.campos = async function (req, res) {
    try {
        const filial = Number(req.query.filial) || 0;
        const contexto = await contextoDaFilial(filial);
        res.json({
            ...regras.catalogo({ editora: contexto.editora, notaDebito: contexto.notaDebito, notaCredito: contexto.notaCredito }),
            contexto: { regime: contexto.regime, faturar_automatico: contexto.faturarAutomatico, editora: contexto.editora, nota_debito: !!contexto.notaDebito, nota_credito: !!contexto.notaCredito },
            padroes: Object.fromEntries(Object.entries(regras.novo()).map(([k, v]) => [k.toLowerCase(), v])),
        });
    } catch (erro) {
        console.log(erro);
        res.status(500).json({ message: 'Erro ao carregar os campos da transação.' });
    }
};

// Todas as configurações da transação (coluna, valor e comentário do banco), para a visualização completa
module.exports.configuracoes = async function (req, res) {
    try {
        const id = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
        const [linha] = await consultar('SELECT * FROM transacoes WHERE ID = :id', { id });
        if (!linha || !(await filiais.liberada(req, linha.FILIAL))) return res.status(404).json({ message: 'Transação não encontrada.' });
        const colunas = await consultar(
            `SELECT COLUMN_NAME coluna, COLUMN_TYPE tipo, COLUMN_COMMENT comentario FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'transacoes' ORDER BY ORDINAL_POSITION`,
            { banco: bancoEmpresa.prefixo() + '_principal' }
        );
        res.json({ data: colunas.map((c) => ({ ...c, valor: linha[c.coluna] })) });
    } catch (erro) {
        console.log(erro);
        res.status(500).json({ message: erro.message || 'Erro ao consultar as configurações.' });
    }
};

/*
 * POST /transacoes — cadastro, de dois jeitos:
 *   - a partir de uma transação modelo ("duplicar_de", ID): copia a configuração, as relações de CFOP e os grupos de
 *     serviço (mesma cópia do "Duplicar transação") e aplica os campos da tela;
 *   - em branco ("filial", sem modelo): os padrões do desktop ao clicar em Novo, mais os campos da tela.
 * Os dois passam pelas regras do tipo (utils/transacao_regras.js) e pela conferência dos vínculos (422 com a lista).
 */
module.exports.create = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (035.02)');

    try {
        const body = { ...(req.body || {}) };
        let origem = null;
        let filial;
        let anterior;
        if (body.duplicar_de) {
            origem = await transacaoVisivel(req, body.duplicar_de);
            if (!origem) return responder422(res, ['Transação modelo não encontrada']);
            filial = Number(origem.filial);
            anterior = { ...(await linhaPorId(origem.id)), ID: 0 };
            if (body.ativa === undefined) body.ativa = 'S';
        } else {
            filial = Number(body.filial) || 0;
            if (!filial) return responder422(res, ['Informe a empresa da transação']);
            if (!(await filiais.liberada(req, filial))) return responder422(res, ['Empresa não encontrada ou não liberada para você']);
            anterior = { ...regras.novo(), ID: 0, FILIAL: filial };
        }
        // O nome é sempre conferido (único na empresa); sem nome no corpo, fica o do modelo
        if (body.nome === undefined) body.nome = anterior.NOME;
        const { registro, colunas, listas, problemas, contexto } = await prepararGravacao({ ...anterior, NOME: null }, body, filial);
        if (problemas.length) return responder422(res, problemas);

        // A transação, o CFOP relacional e os grupos de serviço na mesma transação do banco
        const nova = await principal.transaction(async (transaction) => {
            if (origem) {
                const copia = await duplicacao.duplicar(origem.id, { transaction });
                await gravarColunas(copia.id, registro, colunas, transaction);
                await relacoes.gravar(filial, copia.codigo, listas, transaction);
                return copia;
            }
            const [{ proximo }] = await principal.query('SELECT IFNULL(MAX(CODIGO), 0) + 1 proximo FROM transacoes WHERE FILIAL = :filial FOR UPDATE', { replacements: { filial }, type: QueryTypes.SELECT, transaction });
            const valores = { FILIAL: filial, CODIGO: proximo, ID_RELATORIO_COBRANCA: 0 };
            regras.camposDaBase(contexto).forEach((c) => { valores[c.coluna] = registro[c.coluna]; });
            const nomes = Object.keys(valores);
            const [id] = await principal.query(
                `INSERT INTO transacoes (${nomes.map((c) => `\`${c}\``).join(', ')}) VALUES (${nomes.map((c, i) => `:v${i}`).join(', ')})`,
                { replacements: Object.fromEntries(nomes.map((c, i) => [`v${i}`, valores[c]])), type: QueryTypes.INSERT, transaction }
            );
            await relacoes.gravar(filial, proximo, listas, transaction);
            return { id, codigo: proximo, filial };
        });
        const linha = await linhaPorId(nova.id);

        await auditoria.registrar(req, {
            ...LOG, registroId: nova.id, acao: 'I', depois: await dadosLog(linha),
            descricao: `${nova.codigo} ${registro.NOME}${origem ? ` (a partir da transação ${origem.codigo})` : ' (em branco)'}`,
        });
        res.json({ id: nova.id, codigo: nova.codigo, filial, nome: registro.NOME });
    } catch (erro) {
        console.log(erro);
        res.status(500).json({ message: erro.message || 'Erro ao cadastrar a transação.' });
    }
};

/*
 * POST /transacoes/:id/duplicar — "Duplicar transação" do menu de contexto do desktop (services/geral/transacao_duplicar.js):
 * cópia na mesma empresa, com o código seguinte, a mesma configuração, as relações de CFOP e os grupos de serviço.
 * Corpo opcional: { nome } (sem ele, a cópia fica com o nome da original, como no desktop). Permissão Novo (035.02).
 */
module.exports.duplicar = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'duplicar', 'Novo (035.02)');

    try {
        const origem = await transacaoVisivel(req, req.params.id);
        if (!origem) return res.status(404).json({ message: 'Transação não encontrada.' });
        const { nome, problema } = nomeDaCopia(req.body || {}, origem);
        if (problema) return res.status(422).json({ message: problema, erros: [problema] });

        const copia = await principal.transaction((transaction) => duplicacao.duplicar(origem.id, { nome, transaction }));
        const transacao = await transacaoPorId(copia.id);

        await auditoria.registrar(req, {
            ...LOG, registroId: transacao.id, acao: 'I', depois: await dadosLog(await linhaPorId(transacao.id)),
            descricao: `${transacao.codigo} ${transacao.nome} (duplicada da transação ${origem.codigo}, ID ${origem.id})`,
        });
        res.json({
            id: transacao.id, codigo: transacao.codigo, filial: transacao.filial, nome: transacao.nome,
            relacoes_cfop: copia.relacoesCfop, grupos_servico: copia.gruposServico,
            message: `Transação ${transacao.codigo} criada a partir da ${origem.codigo}.`,
        });
    } catch (erro) {
        console.log(erro);
        res.status(500).json({ message: erro.message || 'Erro ao duplicar a transação.' });
    }
};

/*
 * GET /transacoes/:id/resumo — prévia da listagem: identificação, vínculos, configuração principal e uso
 * (mesmos dados que a consulta mostra; sem bloqueio por permissão, como a consulta).
 */
module.exports.resumo = async function (req, res) {
    try {
        const transacao = await transacaoVisivel(req, req.params.id);
        if (!transacao) return res.status(404).json({ message: 'Transação não encontrada.' });
        const t = transacao.get({ plain: true });
        const um = async (sql, codigo) => (codigo ? (await consultar(sql, { codigo, filial: t.filial }))[0] || null : null);

        const series = [];
        for (const n of [1, 2, 3, 4, 5]) {
            const s = await um('SELECT CODIGO codigo, NOME nome FROM series WHERE CODIGO = :codigo AND FILIAL = :filial', t[`serie${n}`]);
            if (s) series.push(s);
        }
        const usos = [];
        for (const uso of USOS) {
            try {
                const [linha] = await consultar(uso.sql, { filial: t.filial, codigo: t.codigo });
                if (linha && Number(linha.qtd) > 0) usos.push({ nome: uso.nome, quantidade: Number(linha.qtd) });
            } catch (erro) {
                if (!/ER_NO_SUCH_TABLE|ER_BAD_FIELD_ERROR/.test(erro && erro.original ? erro.original.code : '')) throw erro;
            }
        }
        const [vendedores] = await consultar('SELECT COUNT(*) qtd FROM transacoes_vendedor WHERE EMPRESA = :filial AND COD_TRANSACAO = :codigo', { filial: t.filial, codigo: t.codigo });
        const [qtdRelacoes] = await consultar('SELECT COUNT(*) qtd FROM (SELECT DISTINCT CFOP_ORIGEM, CFOP_DESTINO FROM relacao_cfop_transacao WHERE FILIAL = :filial AND CODIGO_TRANSACAO = :codigo) r', { filial: t.filial, codigo: t.codigo });
        const cfops = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => Number(t[`cfop0${n}`]) || 0).filter(Boolean);
        const grupos = await relacoes.lerGrupos(t.filial, t.codigo);
        const nomes = await filtrosTransacao.nomesEmpresas([t.filial]);

        res.json({
            id: t.id, codigo: t.codigo, filial: t.filial, empresa_nome: nomes[Number(t.filial)] || `Empresa ${t.filial}`,
            nome: t.nome, natureza: t.natureza, tipo: t.tipo, tipo_nome: TIPOS[t.tipo] || t.tipo, ent_sai: t.ent_sai, cli_for: t.cli_for,
            ativa: t.ativa === 'N' ? 'N' : 'S',
            plano_contas: await um('SELECT CODIGO codigo, NOME nome FROM plano_financeiro WHERE CODIGO = :codigo', t.centro_custo),
            centro_custo: await um('SELECT CODIGO codigo, NOME nome FROM centro_custo WHERE CODIGO = :codigo', t.depart),
            setor: await um('SELECT CODIGO codigo, NOME nome FROM setores WHERE CODIGO = :codigo', t.setor),
            series,
            configuracao: {
                gera_financeiro: t.gera_financeiro === 'S', tributa: t.tribut === 'S', produtos: t.produtos === 'S', servicos: t.servicos === 'S',
                estoque: filtrosTransacao.ESTOQUE[t.estoque] || t.estoque, referenciar: t.referenciar === 'S',
                gerar_bi: t.gerar_bi === 'S', faturar_automatico: t.faturar_automatico === 'S',
            },
            qtd_cfops: cfops.length, relacoes_cfop: Number(qtdRelacoes.qtd) || 0, grupos_servico: grupos,
            vendedores: Number(vendedores.qtd) || 0, usos,
        });
    } catch (erro) {
        console.log(erro);
        res.status(500).json({ message: erro.message || 'Erro ao consultar a transação.' });
    }
};

/** GET /transacoes/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosTransacao.catalogo(req, res);

/** GET /transacoes/empresas — empresas liberadas ao usuário, com o nome pelo parâmetro EXIBIR_NOME_FILIAL. */
module.exports.empresas = async function (req, res) {
    try {
        res.json({ data: await filtrosTransacao.empresas(req) });
    } catch (erro) {
        console.log(erro);
        res.status(500).json({ message: 'Erro ao carregar as empresas.' });
    }
};

/*
 * PUT /transacoes/:id — alteração pelo ID (a filial e o código não mudam). Só as colunas do catálogo que mudaram são
 * gravadas; as que o SAX Web não edita (relatórios, impressora, cortesia/garantia...) ficam como estão.
 */
module.exports.update = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (035.03)');

    try {
        const transacao = await transacaoVisivel(req, req.params.id);
        if (!transacao) return res.status(404).json({ message: 'Transação não encontrada.' });
        const antes = await linhaPorId(transacao.id);
        if (!antes) return res.status(404).json({ message: 'Transação não encontrada.' });

        const { registro, colunas, listas, problemas } = await prepararGravacao(antes, req.body || {}, Number(antes.FILIAL));
        if (problemas.length) return responder422(res, problemas);

        // Colunas, CFOP relacional e grupos de serviço na mesma transação do banco
        const logAntes = await dadosLog(antes);
        await principal.transaction(async (transaction) => {
            await gravarColunas(antes.ID, registro, colunas, transaction);
            await relacoes.gravar(antes.FILIAL, antes.CODIGO, listas, transaction);
        });
        const logDepois = await dadosLog(await linhaPorId(antes.ID));
        const listasMudaram = ['relacoes_cfop', 'grupos_servico'].some((c) => logAntes[c] !== logDepois[c]);
        if (colunas.length || listasMudaram) {
            await auditoria.registrar(req, { ...LOG, registroId: antes.ID, acao: 'A', antes: logAntes, depois: logDepois, descricao: `${antes.CODIGO} ${registro.NOME}` });
        }
        res.json({ id: antes.ID, codigo: antes.CODIGO, filial: antes.FILIAL, nome: registro.NOME, alteradas: colunas.length + (listasMudaram ? 1 : 0) });
    } catch (erro) {
        console.log(erro);
        res.status(500).json({ message: erro.message || 'Erro ao alterar a transação.' });
    }
};

// Exclusão pelo ID: transação usada em notas, pedidos, MDF-e, PDV, integrações ou SPED não pode ser excluída
module.exports.delete = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (035.04)');

    try {
        const ids = String(req.params.id).split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0);
        const encontradas = await Transacao.findAll({ where: { id: { [Op.in]: ids } } });
        const transacoes = [];
        for (const t of encontradas) if (await filiais.liberada(req, t.filial)) transacoes.push(t);
        if (!transacoes.length) return res.status(404).json({ message: 'Transação(ões) não encontrada(s).' });

        const emUso = [];
        for (const t of transacoes) {
            const usos = [];
            for (const uso of USOS) {
                try {
                    const [linha] = await consultar(uso.sql, { filial: t.filial, codigo: t.codigo });
                    if (linha && Number(linha.qtd) > 0) usos.push(`${uso.nome} (${linha.qtd})`);
                } catch (erro) {
                    // Tabela que não existe neste cliente: não há uso a conferir
                    if (!/ER_NO_SUCH_TABLE|ER_BAD_FIELD_ERROR/.test(erro && erro.original ? erro.original.code : '')) throw erro;
                }
            }
            if (usos.length) emUso.push(`Transação ${t.codigo} da filial ${t.filial}: ${usos.join(', ')}`);
        }
        if (emUso.length) return res.status(409).json({ message: `Transação em uso não pode ser excluída; inative-a. ${emUso.join('; ')}` });

        const linhas = {};
        for (const t of transacoes) linhas[t.id] = await dadosLog(await linhaPorId(t.id));
        await principal.transaction(async (transaction) => {
            for (const t of transacoes) {
                // Liberações por vendedor, CFOP relacional e grupos de serviço da transação saem junto
                await principal.query('DELETE FROM transacoes_vendedor WHERE EMPRESA = :filial AND COD_TRANSACAO = :codigo', { replacements: { filial: t.filial, codigo: t.codigo }, transaction });
                await principal.query('DELETE FROM relacao_cfop_transacao WHERE FILIAL = :filial AND CODIGO_TRANSACAO = :codigo', { replacements: { filial: t.filial, codigo: t.codigo }, transaction });
                await principal.query('DELETE FROM transacoes_grupos_servico WHERE FILIAL = :filial AND TRANSACAO = :codigo', { replacements: { filial: t.filial, codigo: t.codigo }, transaction });
                await t.destroy({ transaction });
            }
        });
        for (const t of transacoes) {
            await auditoria.registrar(req, { ...LOG, registroId: t.id, acao: 'E', antes: linhas[t.id], descricao: `${t.codigo} ${t.nome}` });
        }
        res.json({ message: `${transacoes.length} transação(ões) removida(s).` });
    } catch (erro) {
        console.log(erro);
        res.status(500).json({ message: erro.message || 'Erro ao excluir transações.' });
    }
};

/*
 * GET /transacoes/cfop_documento?cfop=5102 — CFOP do documento recebido para o CFOP relacional: os 3 últimos dígitos
 * (o que o desktop grava) e a descrição da regra de CFOP de mesmo final. 422 se não for CFOP; 404 se nenhuma regra de
 * CFOP termina nesses dígitos.
 */
module.exports.cfopDocumento = async function (req, res) {
    try {
        const sufixo = relacoes.sufixoDe(req.query.cfop);
        if (!sufixo) return res.status(422).json({ message: 'Informe o CFOP do documento com 4 dígitos (ex.: 5102).' });
        const descricoes = await relacoes.descricoesSufixos([sufixo]);
        if (!(sufixo in descricoes)) return res.status(404).json({ message: `Não há regra de CFOP terminada em ${sufixo} (x.${sufixo}).`, sufixo });
        res.json({ sufixo, descricao: descricoes[sufixo] });
    } catch (erro) {
        console.log(erro);
        res.status(500).json({ message: 'Erro ao consultar o CFOP.' });
    }
};

module.exports.getSeriesByTransacao = async function(req, res) {
    try {
        const filial = req.query.filial;
        
        if (!filial) {
            return res.status(400).json({
                success: false,
                message: 'O parâmetro filial é obrigatório'
            });
        }

        const transacao = await Transacao.findOne({
            where: { 
                codigo: helper.verificarDecodificarPk(req.params.id),
                filial: filial
            },
            attributes: ['serie1', 'serie2', 'serie3', 'serie4', 'serie5', 'filial']
        });

        if (!transacao) {
            return res.status(404).json({
                success: false,
                message: 'Transação não encontrada para a filial especificada'
            });
        }

        const seriesIds = [
            transacao.serie1,
            transacao.serie2, 
            transacao.serie3,
            transacao.serie4,
            transacao.serie5
        ].filter(Boolean);

        const series = await Serie.findAll({
            where: { 
                [Op.and]: [
                    { codigo: { [Op.in]: seriesIds } },
                    { filial: transacao.filial }
                ]
            },
            attributes: ['codigo', 'nome', 'serie', 'modelo', 'ult_nf', 'num_auto', 'origem']
        });

        // Numeração pela configuração da série (nota_nucleo.regraNumero, etapa 2 do faturamento de saída): a tela mostra
        // o número sugerido e se ele é editável (NUM_AUTO 2 e 3) ou obrigatório (3, digitado: nota de terceiros)
        const { regraNumero } = require('../../services/financeiro/nota_nucleo');
        const data = series.map((s) => {
            const linha = s.get({ plain: true });
            const modo = String(linha.num_auto ?? '0').trim() || '0';
            const regra = regraNumero({ numAuto: modo, ultNf: linha.ult_nf });
            return { ...linha, num_auto: modo, numero: regra.numero || null, numero_editavel: ['2', '3'].includes(modo), numero_obrigatorio: modo === '3' };
        });

        res.json({
            success: true,
            data
        });

    } catch (error) {
        console.error('Erro ao buscar séries da transação:', error);
        res.status(500).json({
            success: false,
            message: 'Erro ao buscar séries da transação',
            error: error.message
        });
    }
};

module.exports.getCfopsByTransacao = async function(req, res) {
    try {
        const transacao = await Transacao.findOne({
            where: { 
                codigo: helper.verificarDecodificarPk(req.params.id)
            },
            attributes: [
                'cfop01', 'cfop02', 'cfop03', 'cfop04', 
                'cfop05', 'cfop06', 'cfop07', 'cfop08'
            ]
        });

        if (!transacao) {
            return res.status(404).json({
                success: false,
                message: 'Transação não encontrada'
            });
        }

        // Array para armazenar todos os CFOPs encontrados
        const cfopsEncontrados = [];

        // Percorrer cada campo CFOP (1 a 8)
        for (let i = 1; i <= 8; i++) {
            const cfopField = `cfop0${i}`;
            const cfopCodigo = transacao[cfopField];
            
            // Se tiver um código de CFOP válido (diferente de 0 e null)
            if (cfopCodigo && cfopCodigo > 0) {
                // Buscar o CFOP completo na tabela RegraCFOP
                const cfopCompleto = await RegraCFOP.findOne({
                    where: {
                        codigo: cfopCodigo
                    },
                    attributes: ['codigo', 'cfop', 'descricao', 'aplicacao']
                });
                
                if (cfopCompleto) {
                    cfopsEncontrados.push(cfopCompleto);
                }
            }
        }

        res.json({
            success: true,
            data: cfopsEncontrados
        });

    } catch (error) {
        console.error('Erro ao buscar CFOPs da transação:', error);
        res.status(500).json({
            success: false,
            message: 'Erro ao buscar CFOPs da transação',
            error: error.message
        });
    }
};