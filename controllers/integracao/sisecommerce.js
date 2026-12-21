const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/sisecommerce/configuracao');
const { chamadaPermitida } = require('../../services/integracao/sisecommerce/cliente_http');
const { testarConexao } = require('../../services/integracao/sisecommerce/conexao');
const cronSisEcommerce = require('../../services/integracao/sisecommerce/cron');

/*
 * Integração SIS eCommerce — configuração por empresa. Tabela do desktop ${DB_PREFIX}_principal.integracao_sisecommerce
 * (+ colunas da web), listas do desktop integracao_sisecommerce_setor_est (setores do estoque) e vendedores_sax_sisecommerce
 * (cupom ou canal de venda → vendedor), e integracao_sisecommerce_pagamento (só da web).
 *
 *   GET  /integracao/sisecommerce/empresa/:id              configuração (o token nunca volta: só possui_token)   1014.01 / 315.01
 *   PUT  /integracao/sisecommerce/empresa/:id              grava (token vazio mantém o atual)                1014.03 / 315.03
 *   POST /integracao/sisecommerce/testar                   testa com o gravado + o digitado (só consultas)   1014.06 / 315.03
 *   GET  /integracao/sisecommerce/empresa/:id/pagamentos   de-para forma da loja → tipo de recebimento      1014.01 / 315.01
 *   PUT  /integracao/sisecommerce/empresa/:id/pagamentos   grava a lista inteira do de-para + tipo padrão    1014.03 / 315.03
 *   GET  /integracao/sisecommerce/canais                   canais de venda (intermediador) e formas de envio 1014.01 / 315.01
 *   PUT  /integracao/sisecommerce/canais                   grava as duas listas inteiras                    1014.03 / 315.03
 */

const PERMISSOES = {
    consultar: ['1014.01', '315.01'],
    alterar: ['1014.03', '315.03'],
    testar: ['1014.06', '315.03'],
};
const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const FUNCOES = {
    consultar: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)`,
    alterar: `${CAMINHO_1014} &gt; Marcar Alterar (1014.03)`,
    testar: `${CAMINHO_1014} &gt; Marcar Testar conexão (1014.06)`,
};
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v ?? '').trim();
const LOG = {
    tabela: 'integracao_sisecommerce', entidade: 'Integração SIS eCommerce',
    rotulos: {
        ativo: 'Integração ativa', processado_por: 'Processada por', url: 'Endereço da API', apelido_loja: 'Apelido da loja', token: 'Token',
        status_pedido_id: 'Status dos pedidos (entram aprovados)', status_orcamento_id: 'Status dos orçamentos',
        tipo_recebimento_padrao_id: 'Tipo de recebimento padrão', forma_pagamento_padrao_id: 'Forma de pagamento padrão',
        vendedor_padrao_id: 'Vendedor padrão dos pedidos', setor_pedido_id: 'Setor de estoque dos pedidos', transportadora_padrao_id: 'Transportadora padrão',
        frete_pedido: 'Modalidade do frete', separar_produtos: 'Separar os produtos ao importar', calcular_ipi: 'Calcular o IPI ao importar',
        estoque_ao_importar: 'Enviar o estoque dos produtos ao importar', vendedores_cupom: 'Cupons e canais × vendedores',
        integrar_estoque: 'Enviar o estoque', calculo_estoque: 'Cálculo do estoque', formula_estoque: 'Fórmula do estoque', setores_estoque: 'Setores de estoque',
        integrar_preco: 'Enviar os preços', tabela_preco_produto_id: 'Tabela de preços (enviada e dos pedidos)',
        conferencia_noturna: 'Conferência noturna de estoque e preço',
    },
};
const LOG_PAGAMENTO = {
    tabela: 'integracao_sisecommerce_pagamento', entidade: 'SIS eCommerce: forma de pagamento',
    rotulos: { forma: 'Forma da loja', descricao: 'Descrição', tipo_recebimento_id: 'Tipo de recebimento', forma_pagamento_id: 'Forma de pagamento' },
};
const SEGREDOS = [['token', 'Token']];
const FLAGS = ['separar_produtos', 'calcular_ipi', 'estoque_ao_importar', 'integrar_estoque', 'integrar_preco', 'conferencia_noturna'];

async function temPermissao(req, tipo) {
    for (const codigo of PERMISSOES[tipo]) if (await helper.verificarPermissao(codigo, req.userId)) return true;
    return false;
}
function semPermissao(res, acao, tipo) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${FUNCOES[tipo]}</small>`,
        permissao: PERMISSOES[tipo][0],
    });
}
async function empresaExiste(id, req) {
    if (!/^\d+$/.test(String(id))) return false;
    if (req && !(await filiais.liberada(req, Number(id)))) return false;
    return !!(await Empresa.findOne({ where: { codigo: Number(id) }, attributes: ['codigo'] }));
}

function ambiente(conf) {
    return {
        chamadas_liberadas: chamadaPermitida(conf ? conf.urlBase : ''),
        rotina_agendada: cronSisEcommerce.ligado(),
        cifra_configurada: configuracao.cifraDisponivel(),
    };
}

async function contagens(empresaId) {
    const um = async (sql) => {
        try {
            const [l] = await db_principal.query(sql, { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) } });
            return Number(l && l.qtd) || 0;
        } catch (e) { return null; }
    };
    return {
        pedidos_pendentes: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_sisecommerce WHERE EMPRESA_ID = :empresa AND SITUACAO IN ('P', 'E')`),
        pedidos_com_pendencia: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_sisecommerce WHERE EMPRESA_ID = :empresa AND IFNULL(PENDENCIA, '') <> ''`),
        fila: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pendencias_integracao WHERE API = 'SISECOMMERCE' AND EMPRESA_ID = :empresa`),
        chamadas_com_erro_24h: await um(`SELECT COUNT(*) qtd FROM ${P()}_xlog.log_sisecommerce WHERE EMPRESA_ID = :empresa AND (STATUS = 0 OR STATUS >= 400) AND DATA >= DATE_SUB(NOW(), INTERVAL 1 DAY)`),
    };
}

/** Nomes do vendedor e da transportadora padrão (para o campo de busca da tela). */
async function nomesDosCodigos(t) {
    const nome = async (sql, codigo) => {
        if (!(Number(codigo) > 0)) return '';
        const [l] = await db_principal.query(sql, { type: QueryTypes.SELECT, replacements: { c: Number(codigo) } }).catch(() => []);
        return l ? String(l.nome || '').trim() : '';
    };
    return {
        vendedor_padrao_nome: await nome(`SELECT COALESCE(NULLIF(TRIM(NOME), ''), APELIDO) nome FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`, t.vendedor_padrao_id),
        transportadora_padrao_nome: await nome(`SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL) nome FROM ${P()}_publico.cad_forn WHERE CODIGO = :c`, t.transportadora_padrao_id),
    };
}

const PADRAO = {
    configurado: false, ativo: 'N', processado_por: 'DESKTOP', url: '', apelido_loja: '', possui_token: false, token_do_desktop: false,
    erro_credenciais: null, acesso_completo: false, automatica_desktop: 'N', status_pedido_id: null, status_orcamento_id: null,
    tipo_recebimento_padrao_id: null, forma_pagamento_padrao_id: null, vendedor_padrao_id: null, setor_pedido_id: null,
    transportadora_padrao_id: null, frete_pedido: 'C', separar_produtos: 'N', calcular_ipi: 'N', estoque_ao_importar: 'N',
    integrar_estoque: 'S', calculo_estoque: 'ESTOQUE_ATUAL', formula_estoque: '', integrar_preco: 'S', tabela_preco_produto_id: null,
    conferencia_noturna: 'N', ultima_conferencia: null, data_alteracao_web: null,
};

/** Configuração para a tela (sem segredos), também quando a empresa ainda não tem linha. */
async function paraTela(empresaId) {
    const l = await configuracao.linha(empresaId);
    const conf = configuracao.montar(l);
    if (!conf) {
        return { ...PADRAO, empresa_id: Number(empresaId), setores_estoque: [], vendedores_cupom: [], ambiente: ambiente(null) };
    }
    return {
        configurado: true, ...configuracao.paraTela(conf, l), ambiente: ambiente(conf),
        setores_estoque: (await configuracao.setoresEstoque(conf.id)).map((x) => ({ setor: Number(x.setor), nome: x.nome || '' })),
        vendedores_cupom: await configuracao.vendedoresCupom(conf.id),
    };
}

/** Versão para o log de auditoria: o token só como "configurado"/"alterado". */
function paraLog(t, trocados = {}) {
    if (!t || !t.configurado) return null;
    const r = {};
    for (const campo of Object.keys(LOG.rotulos)) r[campo] = t[campo];
    r.token = trocados.token || (t.possui_token ? 'configurado' : '');
    r.setores_estoque = (t.setores_estoque || []).map((x) => x.setor).join(', ');
    r.vendedores_cupom = (t.vendedores_cupom || []).map((x) => `${x.cupom} → ${x.vendedor}`).join(', ');
    return r;
}

/** Códigos de tipo de recebimento e forma de pagamento que existem (para o 422). */
async function existentes({ tipos = [], formas = [], outros = [] }) {
    const r = { tipos: new Set(), formas: new Set(), outros: [] };
    for (const [codigo, sql, rotulo] of outros) {
        if (!(codigo > 0)) continue;
        const [x] = await db_principal.query(sql, { type: QueryTypes.SELECT, replacements: { c: codigo } });
        if (!x) r.outros.push(`${rotulo} ${codigo} não existe`);
    }
    const t = [...new Set(tipos.map(Number).filter((x) => x > 0))];
    const f = [...new Set(formas.map(Number).filter((x) => x > 0))];
    if (t.length) {
        (await db_principal.query(`SELECT CODIGO c FROM ${P()}_financeiro.tip_rece WHERE CODIGO IN (:t) AND IFNULL(ATIVO, 'S') = 'S'`, { type: QueryTypes.SELECT, replacements: { t } }))
            .forEach((x) => r.tipos.add(Number(x.c)));
    }
    if (f.length) {
        (await db_principal.query(`SELECT CODIGO c FROM ${P()}_publico.cad_fpgt WHERE CODIGO IN (:f) AND IFNULL(ATIVO, 'S') = 'S'`, { type: QueryTypes.SELECT, replacements: { f } }))
            .forEach((x) => r.formas.add(Number(x.c)));
    }
    return r;
}

const inteiroOuNulo = (v) => (v === null || v === undefined || texto(v) === '' ? null : (/^\d+$/.test(texto(v)) ? Number(texto(v)) : NaN));

module.exports.obter = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração SIS eCommerce', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const dados = await paraTela(req.params.id);
        res.json({ ...dados, ...(await nomesDosCodigos(dados)), contagens: await contagens(req.params.id) });
    } catch (erro) {
        console.error('Erro em sisecommerce.obter:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar a integração SIS eCommerce.' });
    }
};

module.exports.salvar = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração SIS eCommerce', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const antes = await paraTela(empresaId);
        const valor = (campo, atual) => (b[campo] !== undefined ? b[campo] : atual);
        const problemas = [];

        const ativo = texto(valor('ativo', antes.ativo)).toUpperCase() === 'S' ? 'S' : 'N';
        const processadoPor = texto(valor('processado_por', antes.processado_por)).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP';
        const url = texto(valor('url', antes.url));
        if (url && (!/^https?:\/\/[^\s/]+/i.test(url) || url.length > 200)) problemas.push('Endereço da API inválido (comece com https:// e use até 200 caracteres)');
        const apelido = texto(valor('apelido_loja', antes.apelido_loja));
        if (apelido.length > 200) problemas.push('Apelido da loja aceita no máximo 200 caracteres');
        const statusPedido = inteiroOuNulo(valor('status_pedido_id', antes.status_pedido_id));
        const statusOrcamento = inteiroOuNulo(valor('status_orcamento_id', antes.status_orcamento_id));
        if (Number.isNaN(statusPedido)) problemas.push('Status dos pedidos: use o código numérico do status na loja');
        if (Number.isNaN(statusOrcamento)) problemas.push('Status dos orçamentos: use o código numérico do status na loja');
        if (statusPedido > 0 && statusPedido === statusOrcamento) problemas.push('Os status dos pedidos e dos orçamentos devem ser diferentes');
        const tipoPadrao = inteiroOuNulo(valor('tipo_recebimento_padrao_id', antes.tipo_recebimento_padrao_id));
        const formaPadrao = inteiroOuNulo(valor('forma_pagamento_padrao_id', antes.forma_pagamento_padrao_id));
        if (Number.isNaN(tipoPadrao)) problemas.push('Tipo de recebimento padrão inválido');
        if (Number.isNaN(formaPadrao)) problemas.push('Forma de pagamento padrão inválida');
        const sn = (campo) => (texto(valor(campo, antes[campo])).toUpperCase() === 'S' ? 'S' : 'N');
        const flags = Object.fromEntries(FLAGS.map((c) => [c, sn(c)]));
        const vendedorPadrao = inteiroOuNulo(valor('vendedor_padrao_id', antes.vendedor_padrao_id));
        const setorPedido = inteiroOuNulo(valor('setor_pedido_id', antes.setor_pedido_id));
        const transportadoraPadrao = inteiroOuNulo(valor('transportadora_padrao_id', antes.transportadora_padrao_id));
        const tabelaProduto = inteiroOuNulo(valor('tabela_preco_produto_id', antes.tabela_preco_produto_id));
        [[vendedorPadrao, 'Vendedor padrão'], [setorPedido, 'Setor de estoque dos pedidos'], [transportadoraPadrao, 'Transportadora padrão'], [tabelaProduto, 'Tabela de preços']]
            .forEach(([v, r]) => { if (Number.isNaN(v)) problemas.push(`${r} inválido(a)`); });
        const fretePedido = texto(valor('frete_pedido', antes.frete_pedido) || 'C').toUpperCase();
        if (!configuracao.FRETES.includes(fretePedido)) problemas.push('Modalidade do frete inválida (C, F, T, R, D ou S)');
        const calculoEstoque = texto(valor('calculo_estoque', antes.calculo_estoque) || 'ESTOQUE_ATUAL').toUpperCase();
        if (!configuracao.CALCULOS_ESTOQUE.includes(calculoEstoque)) problemas.push('Cálculo do estoque inválido (ESTOQUE_ATUAL, ESTOQUE_REAL ou ESTOQUE_CUSTOMIZADO)');
        const formulaEstoque = texto(valor('formula_estoque', antes.formula_estoque));
        if (formulaEstoque.length > 200) problemas.push('Fórmula do estoque aceita no máximo 200 caracteres');
        if (calculoEstoque === 'ESTOQUE_CUSTOMIZADO' && !/fun[A-Za-z]+/.test(formulaEstoque)) problemas.push('Com o estoque customizado, informe a fórmula (ex.: funEstoqueAtual - funProdVenda)');
        // Com a web importando os pedidos, o que a importação exige (a tela pede o mesmo)
        if (ativo === 'S' && processadoPor === 'WEB') {
            if (!(statusPedido > 0) && !(statusOrcamento > 0)) problemas.push('Para importar pelo MaestriaTech, informe o status dos pedidos ou o dos orçamentos');
            if (!(vendedorPadrao > 0)) problemas.push('Para importar pelo MaestriaTech, escolha o vendedor padrão');
            if (!(tipoPadrao > 0)) problemas.push('Para importar pelo MaestriaTech, escolha o tipo de recebimento padrão');
            if (flags.integrar_preco === 'S' && !(tabelaProduto > 0)) problemas.push('Para enviar os preços, escolha a tabela de preços');
        }

        let setoresNovos;
        if (b.setores_estoque !== undefined) {
            setoresNovos = Array.isArray(b.setores_estoque) ? [...new Set(b.setores_estoque.map((x) => Number(x && x.setor !== undefined ? x.setor : x)))] : null;
            if (!setoresNovos || setoresNovos.some((x) => !(x > 0))) { problemas.push('Setores de estoque inválidos'); setoresNovos = []; }
        }
        let cuponsNovos;
        if (b.vendedores_cupom !== undefined) {
            if (!Array.isArray(b.vendedores_cupom)) problemas.push('Cupons × vendedores inválidos');
            cuponsNovos = (Array.isArray(b.vendedores_cupom) ? b.vendedores_cupom : []).map((x, i) => ({ linha: i + 1, cupom: texto(x && x.cupom), vendedor: inteiroOuNulo(x && x.vendedor) }));
            const vistos = new Set();
            cuponsNovos.forEach((c) => {
                if (!c.cupom || c.cupom.length > 20) problemas.push(`Cupom da linha ${c.linha}: informe o código do cupom ou do canal (até 20 caracteres)`);
                if (!(c.vendedor > 0)) problemas.push(`Cupom ${c.cupom || `da linha ${c.linha}`}: escolha o vendedor`);
                const chave = c.cupom.toLowerCase();
                if (c.cupom && vistos.has(chave)) problemas.push(`Cupom "${c.cupom}" repetido`);
                vistos.add(chave);
            });
        }

        const novos = {};
        for (const [campo, rotulo] of SEGREDOS) {
            const v = texto(b[campo]);
            if (v.length > 200) problemas.push(`${rotulo} aceita no máximo 200 caracteres`);
            if (v) novos[campo] = v;
        }
        const ok = await existentes({
            tipos: [tipoPadrao].filter((x) => x > 0), formas: [formaPadrao].filter((x) => x > 0),
            outros: [
                [tabelaProduto, `SELECT 1 x FROM ${P()}_publico.tab_precos WHERE CODIGO = :c`, 'Tabela de preços'],
                [vendedorPadrao, `SELECT 1 x FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`, 'Vendedor'],
                [setorPedido, `SELECT 1 x FROM ${P()}_principal.setores WHERE CODIGO = :c`, 'Setor de estoque'],
                [transportadoraPadrao, `SELECT 1 x FROM ${P()}_publico.cad_forn WHERE CODIGO = :c`, 'Transportadora'],
                ...(setoresNovos || []).map((x) => [x, `SELECT 1 x FROM ${P()}_principal.setores WHERE CODIGO = :c`, 'Setor de estoque']),
                ...(cuponsNovos || []).filter((c) => c.vendedor > 0).map((c) => [c.vendedor, `SELECT 1 x FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`, 'Vendedor']),
            ],
        });
        problemas.push(...ok.outros);
        if (tipoPadrao > 0 && !ok.tipos.has(tipoPadrao)) problemas.push(`Tipo de recebimento ${tipoPadrao} não existe ou está inativo`);
        if (formaPadrao > 0 && !ok.formas.has(formaPadrao)) problemas.push(`Forma de pagamento ${formaPadrao} não existe ou está inativa`);

        // Token que valerá depois de gravar (o da web; o do desktop só vale enquanto a web não grava o dela)
        const linhaAtual = await configuracao.linha(empresaId);
        const confAtual = configuracao.montar(linhaAtual);
        let credenciais = {};
        if (confAtual && !confAtual.erroCredenciais && linhaAtual.CREDENCIAIS_WEB) credenciais = configuracao.decifrarCredenciais(empresaId, linhaAtual.CREDENCIAIS_WEB);
        else if (confAtual && confAtual.tokenDoDesktop) credenciais = { token: confAtual.token };
        credenciais = { ...credenciais, ...novos };
        if (ativo === 'S') {
            const falta = [...SEGREDOS.filter(([k]) => !credenciais[k]).map(([, r]) => r), ...(!url ? ['Endereço da API'] : []), ...(!apelido ? ['Apelido da loja'] : [])];
            if (falta.length) problemas.push(`Para ligar, informe: ${falta.join(', ')}`);
        }
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        let cifradas = null;
        try { cifradas = configuracao.cifrarCredenciais(empresaId, credenciais); } catch (erro) {
            return res.status(409).json({ message: erro.message });
        }
        const web = processadoPor === 'WEB';
        const repl = {
            empresa: Number(empresaId), ativo, processado: web ? 'WEB' : null, url: url || null, apelido: apelido || null, credenciais: cifradas,
            statusPedido: statusPedido || 0, statusOrcamento: statusOrcamento || 0, tipo: tipoPadrao || null, forma: formaPadrao || null,
            vendedorPadrao: vendedorPadrao || 0, setorPedido: setorPedido || null, transportadoraPadrao: transportadoraPadrao || 0, fretePedido,
            separar: flags.separar_produtos, ipi: flags.calcular_ipi, estoqueImportar: flags.estoque_ao_importar, integrarEstoque: flags.integrar_estoque,
            calculoEstoque, formulaEstoque: formulaEstoque || null, integrarPreco: flags.integrar_preco, tabelaProduto: tabelaProduto || null,
            conferencia: flags.conferencia_noturna,
        };
        // Com a web processando, a automação do desktop (serviço do Windows) é desligada para não importar em dobro.
        // O token do desktop (TOKEN) não é tocado: o da web fica cifrado em CREDENCIAIS_WEB.
        const sets = `ATIVO = :ativo, PROCESSADO_POR = :processado, URL = :url, APELIDO_LOJA = :apelido, CREDENCIAIS_WEB = :credenciais,
            STATUS_PEDIDO_ID = :statusPedido, STATUS_ORCAMENTO_ID = :statusOrcamento, TIPO_RECEBIMENTO_PEDIDO_ID = :tipo,
            FORMA_PAGAMENTO_PEDIDO_ID = :forma, VENDEDOR_PADRAO_ID = :vendedorPadrao, SETOR_PEDIDO_ID = :setorPedido,
            TRANSPORTADOR_PADRAO_ID = :transportadoraPadrao, FRETE_PEDIDO = :fretePedido, SEPARAR_PRODUTOS_PEDIDO = :separar,
            CALCULAR_IPI_PEDIDO = :ipi, INTEGRA_ESTOQUE_SINCRONIZAR_PED = :estoqueImportar, INTEGRAR_ESTOQUE = :integrarEstoque,
            SINCRONIZAR_ESTOQUE = :calculoEstoque, FORMULA_ESTOQUE = :formulaEstoque, INTEGRAR_PRECO = :integrarPreco,
            TABELA_PRECO_PRODUTO_ID = :tabelaProduto, CONFERENCIA_NOTURNA = :conferencia,
            ${web ? "INTEGRACAO_AUTOMATICA = 'N'," : ''} DATA_ALTERACAO_WEB = NOW()`;
        await db_principal.transaction(async (t) => {
            let integracaoId = linhaAtual ? linhaAtual.ID : null;
            if (!linhaAtual) {
                await db_principal.query(`INSERT INTO ${P()}_principal.integracao_sisecommerce (EMPRESA_ID, ATIVO) VALUES (:empresa, 'N')`, { type: QueryTypes.INSERT, replacements: repl, transaction: t });
                const [nova] = await db_principal.query(`SELECT ID FROM ${P()}_principal.integracao_sisecommerce WHERE EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`, { type: QueryTypes.SELECT, replacements: repl, transaction: t });
                integracaoId = nova.ID;
            }
            await db_principal.query(`UPDATE ${P()}_principal.integracao_sisecommerce SET ${sets} WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { ...repl, id: integracaoId }, transaction: t });
            // Listas do desktop: trocadas inteiras quando vêm na tela
            if (setoresNovos) {
                await db_principal.query(`DELETE FROM ${P()}_principal.integracao_sisecommerce_setor_est WHERE INTEGRACAO_SISECOMMERCE_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const setor of setoresNovos) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.integracao_sisecommerce_setor_est (INTEGRACAO_SISECOMMERCE_ID, SETOR_ESTOQUE_ID) VALUES (:id, :setor)`, { replacements: { id: integracaoId, setor }, transaction: t });
                }
            }
            if (cuponsNovos) {
                await db_principal.query(`DELETE FROM ${P()}_principal.vendedores_sax_sisecommerce WHERE INTEGRACAO_SISECOMMERCE_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const c of cuponsNovos) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.vendedores_sax_sisecommerce (USUARIO_ID, SISECOMMERCE_ID, INTEGRACAO_SISECOMMERCE_ID) VALUES (:vendedor, :cupom, :id)`,
                        { replacements: { id: integracaoId, vendedor: c.vendedor, cupom: c.cupom }, transaction: t });
                }
            }
        });
        const depois = await paraTela(empresaId);
        const trocados = Object.fromEntries(Object.keys(novos).map((k) => [k, antes[`possui_${k}`] ? 'alterado' : 'configurado']));
        await auditoria.registrar(req, {
            ...LOG, registroId: Number(empresaId), acao: linhaAtual ? 'A' : 'I', descricao: `empresa ${empresaId}`,
            antes: linhaAtual ? paraLog(antes) : null, depois: paraLog(depois, trocados),
        });
        if (ativo === 'S') {
            await require('../parametro/integracoes').registrarAtivacao(req, Number(empresaId), 'sisecommerce')
                .catch((e) => console.error('SIS eCommerce: falha ao registrar a ativação na loja de integrações:', e.message));
        }
        res.json({ message: 'Integração SIS eCommerce salva.', data: depois });
    } catch (erro) {
        if (erro instanceof configuracao.ErroConfiguracao) return res.status(409).json({ message: erro.message });
        console.error('Erro em sisecommerce.salvar:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar a integração SIS eCommerce.' });
    }
};

/** Testa a conexão com o que está gravado e o que veio na tela (campos vazios usam os gravados). Só consultas. */
module.exports.testar = async function (req, res) {
    if (!await temPermissao(req, 'testar')) return semPermissao(res, 'testar a integração SIS eCommerce', 'testar');
    const b = req.body || {};
    const empresaId = b.empresa_id ?? b.empresa ?? req.query.empresa;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const gravada = (await configuracao.configuracao(empresaId)) || configuracao.montar({ EMPRESA_ID: empresaId, ATIVO: 'N' });
        const url = texto(b.url) || gravada.url;
        if (url && !/^https?:\/\//i.test(url)) return res.status(422).json({ message: 'Revise os campos: Endereço da API inválido.', campos: ['Endereço da API inválido'] });
        const numero = (v, atual) => (/^\d+$/.test(texto(v)) ? Number(texto(v)) : atual);
        const conf = {
            ...gravada, url, urlBase: configuracao.urlBase(url),
            apelidoLoja: texto(b.apelido_loja) || gravada.apelidoLoja,
            token: texto(b.token) || gravada.token,
            statusPedido: numero(b.status_pedido_id, gravada.statusPedido),
            statusOrcamento: numero(b.status_orcamento_id, gravada.statusOrcamento),
        };
        res.json(await testarConexao(conf));
    } catch (erro) {
        console.error('Erro em sisecommerce.testar:', erro.message);
        res.status(500).json({ message: 'Erro ao testar a integração SIS eCommerce.' });
    }
};

// ------------------------------------------------------------------------------------------- canais de venda e formas de envio

/*
 * Cadastros do desktop que a importação usa e que ficam no fornecedor (Fornecedores > Marketplaces e campo "SISeCommerce"
 * da transportadora). Na web ficam na tela da integração, porque só existem por causa dela:
 *   canais   publico.fornecedor_marketplaces_ids com MARKETPLACE = 'SISECOMMERCE': código do canal de venda da loja
 *            (canal_venda_nome ou canal_venda_id) → fornecedor intermediador, filial e centro de custo do pedido.
 *   envios   publico.cad_forn.SISECOMMERCE_ID: código da forma de envio da loja → transportadora.
 * Valem para todas as empresas (como no desktop: as tabelas não têm empresa).
 */
const LOG_CANAL = {
    tabela: 'cad_forn', entidade: 'Fornecedor',
    rotulos: { canal: 'SIS eCommerce: canal de venda', filial: 'SIS eCommerce: filial do canal', centro_custo: 'SIS eCommerce: centro de custo do canal', forma_envio: 'SIS eCommerce: forma de envio' },
};

async function listarCanais() {
    const linhas = await db_principal.query(`SELECT m.ID id, TRIM(m.MARKETPLACE_ID) canal, m.FORNECEDOR_ID fornecedor,
            COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)) fornecedor_nome, NULLIF(m.FILIAL_SISECOMMERCE_ID, 0) filial,
            NULLIF(m.CENTRO_CUSTO_SISECOMMERCE_ID, 0) centro_custo, TRIM(cc.NOME) centro_custo_nome
          FROM ${P()}_publico.fornecedor_marketplaces_ids m
          LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = m.FORNECEDOR_ID
          LEFT JOIN ${P()}_principal.centro_custo cc ON cc.CODIGO = m.CENTRO_CUSTO_SISECOMMERCE_ID
         WHERE m.MARKETPLACE = 'SISECOMMERCE' ORDER BY m.MARKETPLACE_ID, m.ID`, { type: QueryTypes.SELECT }).catch(async () => db_principal.query(
        `SELECT m.ID id, TRIM(m.MARKETPLACE_ID) canal, m.FORNECEDOR_ID fornecedor, COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)) fornecedor_nome,
                NULLIF(m.FILIAL_SISECOMMERCE_ID, 0) filial, NULLIF(m.CENTRO_CUSTO_SISECOMMERCE_ID, 0) centro_custo, '' centro_custo_nome
           FROM ${P()}_publico.fornecedor_marketplaces_ids m LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = m.FORNECEDOR_ID
          WHERE m.MARKETPLACE = 'SISECOMMERCE' ORDER BY m.MARKETPLACE_ID, m.ID`, { type: QueryTypes.SELECT }));
    return linhas.map((l) => ({ ...l, fornecedor: Number(l.fornecedor), filial: Number(l.filial) || null, centro_custo: Number(l.centro_custo) || null }));
}

async function listarEnvios() {
    const linhas = await db_principal.query(`SELECT CODIGO fornecedor, TRIM(SISECOMMERCE_ID) forma_envio,
            COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) fornecedor_nome
          FROM ${P()}_publico.cad_forn WHERE IFNULL(TRIM(SISECOMMERCE_ID), '') NOT IN ('', '0') ORDER BY SISECOMMERCE_ID, CODIGO`, { type: QueryTypes.SELECT });
    return linhas.map((l) => ({ ...l, fornecedor: Number(l.fornecedor) }));
}

module.exports.canais = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração SIS eCommerce', 'consultar');
        res.json({ canais: await listarCanais(), envios: await listarEnvios() });
    } catch (erro) {
        console.error('Erro em sisecommerce.canais:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar os canais de venda e as formas de envio da SIS eCommerce.' });
    }
};

/**
 * Grava as duas listas inteiras: { canais: [{ canal, fornecedor, filial?, centro_custo? }], envios: [{ forma_envio, fornecedor }] }.
 * Lista ausente fica como está. Tudo numa transação; 422 com todos os problemas.
 */
module.exports.salvarCanais = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração SIS eCommerce', 'alterar');
    try {
        const b = req.body || {};
        const problemas = [];
        const codigoOk = (v) => /^[\p{L}\p{N} _.:/&()+-]+$/u.test(v); // nomes de canal com acento (ex.: "Magazine Luíza")
        let canais = null;
        if (b.canais !== undefined) {
            if (!Array.isArray(b.canais)) problemas.push('Canais de venda inválidos');
            canais = (Array.isArray(b.canais) ? b.canais : []).map((x, i) => ({
                linha: i + 1, canal: texto(x && x.canal), fornecedor: inteiroOuNulo(x && x.fornecedor), filial: inteiroOuNulo(x && x.filial), centro_custo: inteiroOuNulo(x && x.centro_custo),
            }));
            const vistos = new Map();
            for (const c of canais) {
                const nome = c.canal || `linha ${c.linha}`;
                if (!c.canal || c.canal.length > 100 || !codigoOk(c.canal)) problemas.push(`Canal da linha ${c.linha}: informe o nome ou o código do canal de venda (até 100 caracteres)`);
                if (!(c.fornecedor > 0)) problemas.push(`Canal ${nome}: escolha o fornecedor intermediador`);
                if (Number.isNaN(c.filial)) problemas.push(`Canal ${nome}: filial inválida`);
                if (Number.isNaN(c.centro_custo)) problemas.push(`Canal ${nome}: centro de custo inválido`);
                const chave = c.canal.toLowerCase();
                if (c.canal && vistos.has(chave)) problemas.push(`Canal "${c.canal}" repetido (linhas ${vistos.get(chave)} e ${c.linha})`);
                vistos.set(chave, c.linha);
            }
        }
        let envios = null;
        if (b.envios !== undefined) {
            if (!Array.isArray(b.envios)) problemas.push('Formas de envio inválidas');
            envios = (Array.isArray(b.envios) ? b.envios : []).map((x, i) => ({ linha: i + 1, forma_envio: texto(x && x.forma_envio), fornecedor: inteiroOuNulo(x && x.fornecedor) }));
            const formas = new Map();
            const fornecedores = new Map();
            for (const e of envios) {
                const nome = e.forma_envio || `linha ${e.linha}`;
                if (!e.forma_envio || e.forma_envio.length > 50 || !codigoOk(e.forma_envio)) problemas.push(`Forma de envio da linha ${e.linha}: informe o código da forma de envio na loja (até 50 caracteres)`);
                if (!(e.fornecedor > 0)) problemas.push(`Forma de envio ${nome}: escolha a transportadora`);
                const chave = e.forma_envio.toLowerCase();
                if (e.forma_envio && formas.has(chave)) problemas.push(`Forma de envio "${e.forma_envio}" repetida (linhas ${formas.get(chave)} e ${e.linha})`);
                formas.set(chave, e.linha);
                // O código fica num campo da transportadora: uma forma de envio por transportadora (como no desktop)
                if (e.fornecedor > 0 && fornecedores.has(e.fornecedor)) problemas.push(`Transportadora ${e.fornecedor} em duas formas de envio (linhas ${fornecedores.get(e.fornecedor)} e ${e.linha}): cada transportadora guarda um código só`);
                fornecedores.set(e.fornecedor, e.linha);
            }
        }
        if (!canais && !envios) problemas.push('Envie os canais de venda (canais) ou as formas de envio (envios)');
        const ok = await existentes({
            outros: [
                ...(canais || []).filter((c) => c.fornecedor > 0).map((c) => [c.fornecedor, `SELECT 1 x FROM ${P()}_publico.cad_forn WHERE CODIGO = :c`, 'Fornecedor']),
                ...(canais || []).filter((c) => c.filial > 0).map((c) => [c.filial, `SELECT 1 x FROM ${P()}_principal.empresas WHERE FILIAL = :c`, 'Filial']),
                ...(canais || []).filter((c) => c.centro_custo > 0).map((c) => [c.centro_custo, `SELECT 1 x FROM ${P()}_principal.centro_custo WHERE CODIGO = :c`, 'Centro de custo']),
                ...(envios || []).filter((e) => e.fornecedor > 0).map((e) => [e.fornecedor, `SELECT 1 x FROM ${P()}_publico.cad_forn WHERE CODIGO = :c`, 'Transportadora']),
            ],
        });
        problemas.push(...[...new Set(ok.outros)]);
        if (canais) {
            for (const c of canais.filter((x) => x.filial > 0)) {
                if (!(await filiais.liberada(req, c.filial))) problemas.push(`Canal ${c.canal}: a filial ${c.filial} não está liberada para você`);
            }
        }
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${[...new Set(problemas)].join('; ')}.`, campos: [...new Set(problemas)] });

        const antesCanais = await listarCanais();
        const antesEnvios = await listarEnvios();
        const logs = [];
        await db_principal.transaction(async (t) => {
            if (canais) {
                const restantes = new Map(antesCanais.map((a) => [a.id, a]));
                for (const c of canais) {
                    const atual = antesCanais.find((a) => a.canal.toLowerCase() === c.canal.toLowerCase() && a.fornecedor === c.fornecedor && restantes.has(a.id))
                        || antesCanais.find((a) => a.canal.toLowerCase() === c.canal.toLowerCase() && restantes.has(a.id));
                    const novo = { canal: c.canal, filial: c.filial || '', centro_custo: c.centro_custo || '' };
                    if (atual) {
                        restantes.delete(atual.id);
                        const velho = { canal: atual.canal, filial: atual.filial || '', centro_custo: atual.centro_custo || '' };
                        if (atual.fornecedor === c.fornecedor && JSON.stringify(velho) === JSON.stringify(novo)) continue;
                        await db_principal.query(`UPDATE ${P()}_publico.fornecedor_marketplaces_ids SET FORNECEDOR_ID = :fornecedor, MARKETPLACE_ID = :canal,
                            FILIAL_SISECOMMERCE_ID = :filial, CENTRO_CUSTO_SISECOMMERCE_ID = :centro WHERE ID = :id`,
                        { replacements: { fornecedor: c.fornecedor, canal: c.canal, filial: c.filial || 0, centro: c.centro_custo || 0, id: atual.id }, transaction: t });
                        if (atual.fornecedor !== c.fornecedor) {
                            logs.push({ registroId: atual.fornecedor, acao: 'A', antes: velho, depois: { canal: '', filial: '', centro_custo: '' } });
                            logs.push({ registroId: c.fornecedor, acao: 'A', antes: { canal: '', filial: '', centro_custo: '' }, depois: novo });
                        } else logs.push({ registroId: c.fornecedor, acao: 'A', antes: velho, depois: novo });
                    } else {
                        await db_principal.query(`INSERT INTO ${P()}_publico.fornecedor_marketplaces_ids (FORNECEDOR_ID, MARKETPLACE_ID, MARKETPLACE, FILIAL_SISECOMMERCE_ID, CENTRO_CUSTO_SISECOMMERCE_ID)
                            VALUES (:fornecedor, :canal, 'SISECOMMERCE', :filial, :centro)`,
                        { replacements: { fornecedor: c.fornecedor, canal: c.canal, filial: c.filial || 0, centro: c.centro_custo || 0 }, transaction: t });
                        logs.push({ registroId: c.fornecedor, acao: 'A', antes: { canal: '', filial: '', centro_custo: '' }, depois: novo });
                    }
                }
                for (const r of restantes.values()) {
                    await db_principal.query(`DELETE FROM ${P()}_publico.fornecedor_marketplaces_ids WHERE ID = :id`, { replacements: { id: r.id }, transaction: t });
                    logs.push({ registroId: r.fornecedor, acao: 'A', antes: { canal: r.canal, filial: r.filial || '', centro_custo: r.centro_custo || '' }, depois: { canal: '', filial: '', centro_custo: '' } });
                }
            }
            if (envios) {
                const novoPor = new Map(envios.map((e) => [e.fornecedor, e.forma_envio]));
                const velhoPor = new Map(antesEnvios.map((e) => [e.fornecedor, e.forma_envio]));
                for (const [fornecedor, forma] of velhoPor) {
                    if (novoPor.get(fornecedor) === forma) continue;
                    if (!novoPor.has(fornecedor)) {
                        await db_principal.query(`UPDATE ${P()}_publico.cad_forn SET SISECOMMERCE_ID = NULL WHERE CODIGO = :c`, { replacements: { c: fornecedor }, transaction: t });
                        logs.push({ registroId: fornecedor, acao: 'A', antes: { forma_envio: forma }, depois: { forma_envio: '' } });
                    }
                }
                for (const [fornecedor, forma] of novoPor) {
                    if (velhoPor.get(fornecedor) === forma) continue;
                    await db_principal.query(`UPDATE ${P()}_publico.cad_forn SET SISECOMMERCE_ID = :forma WHERE CODIGO = :c`, { replacements: { c: fornecedor, forma }, transaction: t });
                    logs.push({ registroId: fornecedor, acao: 'A', antes: { forma_envio: velhoPor.get(fornecedor) || '' }, depois: { forma_envio: forma } });
                }
            }
        });
        for (const l of logs) await auditoria.registrar(req, { ...LOG_CANAL, ...l, descricao: `fornecedor ${l.registroId}: vínculo com a SIS eCommerce` });
        res.json({ message: `Canais de venda e formas de envio da SIS eCommerce salvos (${logs.length} alteração(ões)).`, canais: await listarCanais(), envios: await listarEnvios(), alteracoes: logs.length });
    } catch (erro) {
        console.error('Erro em sisecommerce.salvarCanais:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar os canais de venda e as formas de envio da SIS eCommerce.' });
    }
};

// ------------------------------------------------------------------------------------------- de-para de pagamento

module.exports.pagamentos = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração SIS eCommerce', 'consultar');
        const empresaId = req.params.id;
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await configuracao.configuracao(empresaId);
        const lista = await configuracao.deparaPagamentos(empresaId);
        let semDepara = [];
        try {
            semDepara = await db_principal.query(`SELECT p.FORMA_PAGAMENTO forma, COUNT(*) pedidos FROM ${P()}_principal.pedido_sisecommerce p
                WHERE p.EMPRESA_ID = :empresa AND IFNULL(p.FORMA_PAGAMENTO, '') <> ''
                  AND NOT EXISTS (SELECT 1 FROM ${P()}_principal.integracao_sisecommerce_pagamento d WHERE d.EMPRESA_ID = p.EMPRESA_ID AND d.FORMA = p.FORMA_PAGAMENTO)
                GROUP BY p.FORMA_PAGAMENTO ORDER BY pedidos DESC LIMIT 50`, { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) } });
        } catch (e) { semDepara = []; }
        res.json({
            empresa_id: Number(empresaId),
            tipo_recebimento_padrao_id: conf ? conf.tipoRecebimentoPadrao : null,
            data: lista,
            formas_sem_depara: semDepara.map((x) => ({ forma: x.forma, pedidos: Number(x.pedidos) })),
        });
    } catch (erro) {
        console.error('Erro em sisecommerce.pagamentos:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar o de-para de pagamentos da SIS eCommerce.' });
    }
};

module.exports.salvarPagamentos = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração SIS eCommerce', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const entrada = Array.isArray(b.formas) ? b.formas : null;
        const problemas = [];
        if (!entrada) problemas.push('Envie a lista de formas (formas: [...])');
        const itens = (entrada || []).map((m, i) => ({
            linha: i + 1, forma: texto(m && m.forma), descricao: texto(m && m.descricao).slice(0, 100) || null,
            tipo_recebimento_id: inteiroOuNulo(m && m.tipo_recebimento_id), forma_pagamento_id: inteiroOuNulo(m && m.forma_pagamento_id),
        }));
        const vistos = new Map();
        for (const it of itens) {
            const nome = it.forma || `linha ${it.linha}`;
            if (!it.forma) problemas.push(`Linha ${it.linha}: informe o código da forma de pagamento da loja`);
            else if (it.forma.length > 100 || !/^[A-Za-z0-9_.:-]+$/.test(it.forma)) problemas.push(`${nome}: código da forma inválido (letras, números, _ . : -; até 100)`);
            const chave = it.forma.toLowerCase();
            if (it.forma && vistos.has(chave)) problemas.push(`${nome}: forma repetida (linhas ${vistos.get(chave)} e ${it.linha})`);
            if (it.forma) vistos.set(chave, it.linha);
            if (!it.tipo_recebimento_id || Number.isNaN(it.tipo_recebimento_id)) problemas.push(`${nome}: informe o tipo de recebimento`);
            if (Number.isNaN(it.forma_pagamento_id)) problemas.push(`${nome}: forma de pagamento do MaestriaTech inválida`);
        }
        const tipoPadrao = b.tipo_recebimento_padrao_id !== undefined ? inteiroOuNulo(b.tipo_recebimento_padrao_id) : undefined;
        if (Number.isNaN(tipoPadrao)) problemas.push('Tipo de recebimento padrão inválido');
        const ok = await existentes({
            tipos: [...itens.map((i) => i.tipo_recebimento_id), tipoPadrao].filter((x) => x > 0),
            formas: itens.map((i) => i.forma_pagamento_id).filter((x) => x > 0),
        });
        for (const it of itens) {
            if (it.tipo_recebimento_id > 0 && !ok.tipos.has(it.tipo_recebimento_id)) problemas.push(`${it.forma || `Linha ${it.linha}`}: tipo de recebimento ${it.tipo_recebimento_id} não existe ou está inativo`);
            if (it.forma_pagamento_id > 0 && !ok.formas.has(it.forma_pagamento_id)) problemas.push(`${it.forma || `Linha ${it.linha}`}: forma de pagamento ${it.forma_pagamento_id} não existe ou está inativa`);
        }
        if (tipoPadrao > 0 && !ok.tipos.has(tipoPadrao)) problemas.push(`Tipo de recebimento padrão ${tipoPadrao} não existe ou está inativo`);
        const linhaConf = await configuracao.linha(empresaId);
        if (tipoPadrao !== undefined && !linhaConf) problemas.push('Grave a conexão da integração antes do tipo de recebimento padrão');
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        const antes = await configuracao.deparaPagamentos(empresaId);
        const porForma = new Map(antes.map((a) => [a.forma.toLowerCase(), a]));
        const usuario = Number(req.userId) || null;
        const logs = [];
        await db_principal.transaction(async (t) => {
            for (const it of itens) {
                const atual = porForma.get(it.forma.toLowerCase());
                const novo = { forma: it.forma, descricao: it.descricao, tipo_recebimento_id: it.tipo_recebimento_id, forma_pagamento_id: it.forma_pagamento_id || null };
                if (atual) {
                    porForma.delete(it.forma.toLowerCase());
                    const velho = { forma: atual.forma, descricao: atual.descricao, tipo_recebimento_id: atual.tipo_recebimento_id, forma_pagamento_id: atual.forma_pagamento_id };
                    if (JSON.stringify(velho) === JSON.stringify(novo)) continue;
                    await db_principal.query(`UPDATE ${P()}_principal.integracao_sisecommerce_pagamento SET FORMA = :forma, DESCRICAO = :descricao,
                        TIPO_RECEBIMENTO_ID = :tipo, FORMA_PAGAMENTO_ID = :formaSax, USUARIO_ID = :usuario, DATA_ALTERACAO = NOW() WHERE ID = :id`, {
                        type: QueryTypes.UPDATE, transaction: t,
                        replacements: { forma: it.forma, descricao: it.descricao, tipo: it.tipo_recebimento_id, formaSax: it.forma_pagamento_id || null, usuario, id: atual.id },
                    });
                    logs.push({ registroId: atual.id, acao: 'A', antes: velho, depois: novo, descricao: it.forma });
                } else {
                    const [id] = await db_principal.query(`INSERT INTO ${P()}_principal.integracao_sisecommerce_pagamento
                        (EMPRESA_ID, FORMA, DESCRICAO, TIPO_RECEBIMENTO_ID, FORMA_PAGAMENTO_ID, USUARIO_ID, DATA_ALTERACAO)
                        VALUES (:empresa, :forma, :descricao, :tipo, :formaSax, :usuario, NOW())`, {
                        type: QueryTypes.INSERT, transaction: t,
                        replacements: { empresa: Number(empresaId), forma: it.forma, descricao: it.descricao, tipo: it.tipo_recebimento_id, formaSax: it.forma_pagamento_id || null, usuario },
                    });
                    logs.push({ registroId: id, acao: 'I', antes: null, depois: novo, descricao: it.forma });
                }
            }
            for (const restante of porForma.values()) {
                await db_principal.query(`DELETE FROM ${P()}_principal.integracao_sisecommerce_pagamento WHERE ID = :id`, { type: QueryTypes.DELETE, transaction: t, replacements: { id: restante.id } });
                logs.push({
                    registroId: restante.id, acao: 'E', descricao: restante.forma, depois: null,
                    antes: { forma: restante.forma, descricao: restante.descricao, tipo_recebimento_id: restante.tipo_recebimento_id, forma_pagamento_id: restante.forma_pagamento_id },
                });
            }
            if (tipoPadrao !== undefined && linhaConf && (Number(linhaConf.TIPO_RECEBIMENTO_PEDIDO_ID) || null) !== (tipoPadrao || null)) {
                await db_principal.query(`UPDATE ${P()}_principal.integracao_sisecommerce SET TIPO_RECEBIMENTO_PEDIDO_ID = :tipo, DATA_ALTERACAO_WEB = NOW() WHERE ID = :id`,
                    { type: QueryTypes.UPDATE, transaction: t, replacements: { tipo: tipoPadrao || null, id: linhaConf.ID } });
                logs.push({
                    log: LOG, registroId: Number(empresaId), acao: 'A', descricao: `empresa ${empresaId}`,
                    antes: { tipo_recebimento_padrao_id: Number(linhaConf.TIPO_RECEBIMENTO_PEDIDO_ID) || null }, depois: { tipo_recebimento_padrao_id: tipoPadrao || null },
                });
            }
        });
        for (const l of logs) {
            const { log = LOG_PAGAMENTO, ...resto } = l;
            await auditoria.registrar(req, { ...log, ...resto, descricao: log === LOG ? resto.descricao : `empresa ${empresaId}: ${resto.descricao}` });
        }
        const lista = await configuracao.deparaPagamentos(empresaId);
        res.json({ message: `De-para de pagamentos salvo (${lista.length} forma(s)).`, data: lista, alteracoes: logs.length });
    } catch (erro) {
        console.error('Erro em sisecommerce.salvarPagamentos:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar o de-para de pagamentos da SIS eCommerce.' });
    }
};

module.exports.PERMISSOES = PERMISSOES;
module.exports.temPermissao = temPermissao;
module.exports.empresaExiste = empresaExiste;
