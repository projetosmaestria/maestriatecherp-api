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

// Cadastros > Colaboradores > Configurar Permissões > Cadastros > 035 - Transações
const PERMISSAO_NOVO = '035.02';
const PERMISSAO_ALTERAR = '035.03';
const PERMISSAO_EXCLUIR = '035.04';
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 035 - Transações';

// Etapa 1: só estes campos são gravados pelo SAX Web; as demais configurações seguem no SAX desktop
const TIPOS = { L: 'Complemento', C: 'Compra/Aquisição', H: 'Conhecimento de transporte', D: 'Devolução', O: 'Outras entradas/saídas', T: 'Transferência', V: 'Venda/Prestação de serviços', P: 'Permuta' };
const ORDENACOES = { codigo: 'codigo', nome: 'nome', natureza: 'natureza', tipo: 'tipo', ent_sai: 'ent_sai', cli_for: 'cli_for', filial: 'filial', ativa: 'ativa' };
const LOG = {
    tabela: 'transacoes',
    entidade: 'Transação',
    rotulos: {
        filial: 'Filial', codigo: 'Código', nome: 'Nome', natureza: 'Natureza da operação', tipo: 'Tipo', ent_sai: 'Entrada/Saída',
        cli_for: 'Cliente/Fornecedor', ativa: 'Ativa', centro_custo: 'Plano de contas', depart: 'Centro de custo', setor: 'Setor',
        serie1: 'Série 1', serie2: 'Série 2', serie3: 'Série 3', serie4: 'Série 4', serie5: 'Série 5',
    },
};
const CAMPOS_LOG = Object.keys(LOG.rotulos);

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

// Registro no formato do log: só os campos da Etapa 1, com o tipo por extenso
function paraLog(t) {
    if (!t) return null;
    const d = typeof t.get === 'function' ? t.get({ plain: true }) : t;
    const dados = {};
    CAMPOS_LOG.forEach((c) => { dados[c] = d[c]; });
    dados.tipo = TIPOS[d.tipo] || d.tipo;
    dados.ent_sai = { E: 'Entrada', S: 'Saída' }[d.ent_sai] || d.ent_sai;
    dados.cli_for = { C: 'Cliente', F: 'Fornecedor' }[d.cli_for] || d.cli_for;
    return dados;
}

// Valida os campos da Etapa 1. "atual" é a transação gravada (alteração) ou a de origem (duplicar)
async function montarDados(body, criando, atual) {
    const dados = {};
    const problemas = [];
    const informado = (c) => criando || body[c] !== undefined;
    const filial = criando ? Number(body.filial) || 0 : Number(atual.filial);

    if (criando) {
        if (!filial) problemas.push('Informe a filial');
        else if (!(await consultar('SELECT COUNT(*) qtd FROM empresas WHERE FILIAL = :filial', { filial }))[0].qtd) problemas.push('Filial não encontrada');
        dados.filial = filial;
    }
    if (informado('nome')) {
        dados.nome = String(body.nome || '').trim();
        if (!dados.nome) problemas.push('Informe o nome');
        else if (dados.nome.length > 50) problemas.push('O nome deve ter até 50 caracteres');
    }
    if (informado('natureza')) {
        dados.natureza = String(body.natureza || '').trim();
        if (!dados.natureza) problemas.push('Informe a natureza da operação');
        else if (dados.natureza.length > 100) problemas.push('A natureza da operação deve ter até 100 caracteres');
    }
    if (informado('tipo')) {
        dados.tipo = String(body.tipo || '');
        if (!TIPOS[dados.tipo]) problemas.push('Tipo inválido');
    }
    if (informado('ent_sai')) {
        dados.ent_sai = String(body.ent_sai || '');
        if (!['E', 'S'].includes(dados.ent_sai)) problemas.push('Informe se é entrada ou saída');
    }
    if (informado('cli_for')) {
        dados.cli_for = String(body.cli_for || '');
        if (!['C', 'F'].includes(dados.cli_for)) problemas.push('Informe se é de cliente ou de fornecedor');
    }
    if (body.ativa !== undefined) dados.ativa = body.ativa === 'N' ? 'N' : 'S';

    // Vínculos opcionais (0 = sem vínculo, como no desktop)
    const vinculo = async (campo, sql, rotulo) => {
        if (!informado(campo)) return;
        dados[campo] = Number(body[campo]) || 0;
        if (dados[campo] && !(await consultar(sql, { codigo: dados[campo], filial }))[0].qtd) problemas.push(`${rotulo} não encontrado`);
    };
    // CENTRO_CUSTO guarda o plano de contas (plano_financeiro) e DEPART o centro de custo, como na listagem
    await vinculo('centro_custo', 'SELECT COUNT(*) qtd FROM plano_financeiro WHERE CODIGO = :codigo', 'Plano de contas');
    await vinculo('depart', 'SELECT COUNT(*) qtd FROM centro_custo WHERE CODIGO = :codigo', 'Centro de custo');
    await vinculo('setor', 'SELECT COUNT(*) qtd FROM setores WHERE CODIGO = :codigo', 'Setor');
    for (const n of [1, 2, 3, 4, 5]) {
        await vinculo(`serie${n}`, 'SELECT COUNT(*) qtd FROM series WHERE CODIGO = :codigo AND FILIAL = :filial', `Série ${n} (da mesma filial)`);
    }
    return { dados, problemas };
}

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
        const catalogoColunas = filtrosTransacao.colunas();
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

// Leitura pelo ID (o código se repete entre filiais). Traz os nomes dos vínculos da Etapa 1
module.exports.read = async function (req, res) {
    try {
        const transacao = await transacaoVisivel(req, req.params.id);
        if (!transacao) return res.status(404).json({ success: false, message: 'Transação não encontrada.' });

        const t = transacao.get({ plain: true });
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
        res.json(t);
    } catch (erro) {
        console.log(erro);
        res.status(500).json({ success: false, message: erro.message || 'Erro ao consultar a transação.' });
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

// Cadastro: copia todas as configurações da transação modelo ("duplicar_de", ID, mesma filial) e aplica os campos informados
module.exports.create = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (035.02)');

    try {
        const body = { ...(req.body || {}) };
        // A transação nova sempre parte de um modelo: são dezenas de configurações fiscais obrigatórias
        // que, na Etapa 1, só o SAX desktop edita
        if (!body.duplicar_de) return res.status(422).json({ message: 'Escolha a transação modelo; a nova transação copia as configurações dela' });
        const origem = await transacaoVisivel(req, body.duplicar_de);
        if (!origem) return res.status(422).json({ message: 'Transação de origem não encontrada' });
        body.filial = origem.filial;
        // O que não vier no corpo mantém o valor do modelo (ex.: séries, plano de contas)
        CAMPOS_LOG.filter((c) => !['filial', 'codigo'].includes(c)).forEach((c) => {
            if (body[c] === undefined) body[c] = origem[c];
        });
        const { dados, problemas } = await montarDados(body, true, origem);
        if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });
        delete dados.filial;
        if (!dados.ativa) dados.ativa = 'S';

        // Mesma cópia do "Duplicar transação" (configuração, relações de CFOP e grupos de serviço) e depois os campos da tela
        const copia = await principal.transaction(async (transaction) => {
            const nova = await duplicacao.duplicar(origem.id, { transaction });
            await Transacao.update(dados, { where: { id: nova.id }, transaction });
            return nova;
        });
        const transacao = await transacaoPorId(copia.id);

        await auditoria.registrar(req, { ...LOG, registroId: transacao.id, acao: 'I', depois: paraLog(transacao), descricao: `${transacao.codigo} ${transacao.nome} (a partir da transação ${origem.codigo})` });
        res.json(transacao);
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
            ...LOG, registroId: transacao.id, acao: 'I', depois: paraLog(transacao),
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
        const [relacoes] = await consultar('SELECT COUNT(*) qtd FROM relacao_cfop_transacao WHERE FILIAL = :filial AND CODIGO_TRANSACAO = :codigo', { filial: t.filial, codigo: t.codigo });
        const cfops = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => Number(t[`cfop0${n}`]) || 0).filter(Boolean);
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
            qtd_cfops: cfops.length, relacoes_cfop: Number(relacoes.qtd) || 0,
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

// Alteração pelo ID, só dos campos da Etapa 1 (a filial e o código não mudam)
module.exports.update = async function (req, res) {
    if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (035.03)');

    try {
        const transacao = await transacaoVisivel(req, req.params.id);
        if (!transacao) return res.status(404).json({ message: 'Transação não encontrada.' });

        const { dados, problemas } = await montarDados(req.body || {}, false, transacao);
        if (problemas.length) return res.status(422).json({ message: problemas.join('; ') });

        const antes = paraLog(transacao);
        await transacao.update(dados);
        await auditoria.registrar(req, { ...LOG, registroId: transacao.id, acao: 'A', antes, depois: paraLog(transacao), descricao: `${transacao.codigo} ${transacao.nome}` });
        res.json(transacao);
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

        await principal.transaction(async (transaction) => {
            for (const t of transacoes) {
                // Liberações por vendedor e CFOPs da transação saem junto
                await principal.query('DELETE FROM transacoes_vendedor WHERE EMPRESA = :filial AND COD_TRANSACAO = :codigo', { replacements: { filial: t.filial, codigo: t.codigo }, transaction });
                await principal.query('DELETE FROM relacao_cfop_transacao WHERE FILIAL = :filial AND CODIGO_TRANSACAO = :codigo', { replacements: { filial: t.filial, codigo: t.codigo }, transaction });
                await t.destroy({ transaction });
            }
        });
        for (const t of transacoes) {
            await auditoria.registrar(req, { ...LOG, registroId: t.id, acao: 'E', antes: paraLog(t), descricao: `${t.codigo} ${t.nome}` });
        }
        res.json({ message: `${transacoes.length} transação(ões) removida(s).` });
    } catch (erro) {
        console.log(erro);
        res.status(500).json({ message: erro.message || 'Erro ao excluir transações.' });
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
            attributes: ['codigo', 'nome']
        });

        res.json({
            success: true,
            data: series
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