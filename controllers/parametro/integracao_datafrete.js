const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/logistica/datafrete/configuracao');
const cotacao = require('../../services/logistica/datafrete/cotacao');
const http = require('../../services/logistica/datafrete/cliente_http');

/*
 * Parâmetros e Configurações > Integrações > Datafrete (antes, menu "Datafrete" da tela Empresas do desktop,
 * uFrmParametroDatafrete.pas) e a cotação de frete do orçamento/pedido.
 *
 *   GET  /empresa/:id/integracao_datafrete            configuração (o token nunca volta)
 *   PUT  /empresa/:id/integracao_datafrete            grava (token vazio mantém o atual)
 *   POST /empresa/:id/integracao_datafrete/testar     simula um frete de 1 caixa de 1 kg da empresa para ela mesma
 *   GET  /datafrete/ativa                             { ativa, empresas } — alguma empresa com a integração ligada
 *   GET  /datafrete/caracteristicas                   características cadastradas (para largura, altura e comprimento)
 *   POST /datafrete/cotar                             cotação de frete (services/logistica/datafrete/cotacao.js)
 *
 * Permissões da configuração: 1014 (.01 consultar, .03 alterar, .06 testar) ou, na transição, 315 (.01 / .03), como as
 * outras integrações. A cotação não grava nada: vale para quem está no orçamento/pedido (o pedido é gravado depois,
 * com as permissões dele).
 */

const PERMISSOES = {
    consultar: ['1014.01', '315.01'],
    alterar: ['1014.03', '315.03'],
    testar: ['1014.06', '315.03'],
};
const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const FUNCOES = { consultar: 'Consultar (1014.01)', alterar: 'Alterar (1014.03)', testar: 'Testar conexão (1014.06)' };

const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v ?? '').trim();
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';

const ROTULOS_SKU = { CODIGO: 'Código do produto', IDENTIFICACAO_1: 'Identificação 1', IDENTIFICACAO_2: 'Identificação 2' };
const ROTULOS_ORDEM = { MENOR_VALOR: 'Menor valor', MENOR_PRAZO: 'Menor prazo' };
const ROTULOS_UNIDADE = { CENTIMETRO: 'Centímetros', METRO: 'Metros' };

const LOG = {
    tabela: 'integracao_datafrete',
    entidade: 'Integração Datafrete',
    rotulos: {
        ativo: 'Integração ativa', url: 'URL', token: 'Token', sku: 'Código do produto enviado', ordem: 'Ordem das opções de frete',
        unidade: 'Unidade das medidas', largura: 'Característica da largura', altura: 'Característica da altura', comprimento: 'Característica do comprimento',
    },
};

async function temPermissao(req, tipo) {
    for (const codigo of PERMISSOES[tipo]) {
        if (await helper.verificarPermissao(codigo, req.userId)) return true;
    }
    return false;
}

function semPermissao(res, acao, tipo) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_1014} &gt; Marcar ${FUNCOES[tipo]}</small>`,
    });
}

async function empresaExiste(id, req) {
    if (!/^\d+$/.test(String(id))) return false;
    if (req && !(await filiais.liberada(req, Number(id)))) return false;
    return !!(await Empresa.findOne({ where: { codigo: Number(id) }, attributes: ['codigo'] }));
}

async function caracteristicas(ids) {
    const lista = ids.filter((n) => Number(n) > 0);
    if (!lista.length) return new Map();
    const linhas = await db_principal.query(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM ${P()}_publico.caracteristicas WHERE CODIGO IN (:ids)`,
        { type: QueryTypes.SELECT, replacements: { ids: lista } });
    return new Map(linhas.map((l) => [Number(l.codigo), l.descricao]));
}

/** Dados da tela (sem o token). */
async function paraTela(empresaId) {
    const c = await configuracao.daEmpresa(empresaId);
    if (!c) {
        return {
            empresa_id: Number(empresaId), configurado: false, ativo: 'N', url: '', acesso_configurado: false, sku: 'CODIGO', ordem: 'MENOR_VALOR',
            unidade: 'CENTIMETRO', largura: null, altura: null, comprimento: null,
        };
    }
    const nomes = await caracteristicas([c.larguraId, c.alturaId, c.comprimentoId]);
    const carac = (id) => (id ? { codigo: id, descricao: nomes.get(id) || null } : null);
    return {
        empresa_id: Number(empresaId), configurado: true, ativo: c.ativo, url: c.url, acesso_configurado: c.token !== '',
        sku: c.sku, ordem: c.ordem, unidade: c.unidade,
        largura: carac(c.larguraId), altura: carac(c.alturaId), comprimento: carac(c.comprimentoId),
    };
}

function paraLog(t, novoToken = '') {
    if (!t) return null;
    const carac = (x) => (x ? `${x.codigo}${x.descricao ? ` - ${x.descricao}` : ''}` : '');
    return {
        ativo: t.ativo, url: t.url, token: novoToken || (t.acesso_configurado ? 'configurado' : ''),
        sku: ROTULOS_SKU[t.sku], ordem: ROTULOS_ORDEM[t.ordem], unidade: ROTULOS_UNIDADE[t.unidade],
        largura: carac(t.largura), altura: carac(t.altura), comprimento: carac(t.comprimento),
    };
}

module.exports.obter = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração com a Datafrete', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        res.json(await paraTela(req.params.id));
    } catch (erro) {
        console.error('Erro em integracao_datafrete.obter:', erro);
        res.status(500).json({ message: 'Erro ao consultar a integração com a Datafrete.' });
    }
};

/** Confere o corpo: { dados, token, problemas }. Campos que não vieram mantêm o valor atual. */
async function montarDados(corpo, atual) {
    const b = corpo || {};
    const valor = (campo, padrao) => (b[campo] !== undefined ? texto(b[campo]) : padrao);
    const carac = (campo) => {
        if (b[campo] === undefined) return atual && atual[campo] ? atual[campo].codigo : 0;
        const t = texto(b[campo]);
        return /^\d+$/.test(t) ? Number(t) : (t === '' ? 0 : NaN);
    };
    const problemas = [];
    const dados = {
        ativo: valor('ativo', atual ? atual.ativo : 'N') === 'S' ? 'S' : 'N',
        url: valor('url', atual ? atual.url : '').replace(/\/+$/, ''),
        sku: valor('sku', atual ? atual.sku : 'CODIGO'),
        ordem: valor('ordem', atual ? atual.ordem : 'MENOR_VALOR'),
        unidade: valor('unidade', atual ? atual.unidade : 'CENTIMETRO'),
        largura: carac('largura'),
        altura: carac('altura'),
        comprimento: carac('comprimento'),
    };
    const token = texto(b.token);
    if (dados.url && !/^https?:\/\/[^\s/]+/i.test(dados.url)) problemas.push('URL de acesso inválida (use o endereço completo, começando com https://)');
    if (dados.url.length > 255) problemas.push('URL de acesso aceita no máximo 255 caracteres');
    if (token.length > 255) problemas.push('Token aceita no máximo 255 caracteres');
    if (!configuracao.SKUS.includes(dados.sku)) problemas.push('Código do produto enviado: escolha código, identificação 1 ou identificação 2');
    if (!configuracao.ORDENS.includes(dados.ordem)) problemas.push('Ordem das opções: escolha menor valor ou menor prazo');
    if (!configuracao.UNIDADES.includes(dados.unidade)) problemas.push('Unidade das medidas: escolha centímetros ou metros');
    const nomes = { largura: 'largura', altura: 'altura', comprimento: 'comprimento' };
    const existentes = await caracteristicas([dados.largura, dados.altura, dados.comprimento].filter((n) => Number.isFinite(n)));
    for (const campo of Object.keys(nomes)) {
        if (!Number.isFinite(dados[campo])) problemas.push(`Característica da ${nomes[campo]}: código inválido`);
        else if (dados[campo] && !existentes.has(dados[campo])) problemas.push(`Característica da ${nomes[campo]}: código ${dados[campo]} não cadastrado`);
    }
    if (dados.ativo === 'S') {
        if (!dados.url) problemas.push('Para ligar, informe a URL de acesso');
        if (!token && !(atual && atual.acesso_configurado)) problemas.push('Para ligar, informe o token');
        for (const campo of Object.keys(nomes)) if (dados[campo] === 0) problemas.push(`Para ligar, informe a característica da ${nomes[campo]}`);
    }
    return { dados, token, problemas };
}

module.exports.salvar = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração com a Datafrete', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const antes = await paraTela(empresaId);
        const { dados, token, problemas } = await montarDados(req.body, antes.configurado ? antes : null);
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        const valores = {
            empresaId: Number(empresaId), ativo: dados.ativo, url: dados.url, token: token || null, sku: dados.sku, ordem: dados.ordem,
            unidade: dados.unidade, largura: dados.largura || null, altura: dados.altura || null, comprimento: dados.comprimento || null,
        };
        const linha = await configuracao.linhaDaEmpresa(empresaId);
        if (linha) {
            await db_principal.query(`
                UPDATE ${P()}_principal.integracao_datafrete
                   SET ATIVO = :ativo, URL = :url, SKU_PRODUTO = :sku, CONSULTA_FRETE = :ordem, CARACTERISTICA_UNIDADEMEDIDA = :unidade,
                       CARACTERISTICA_LARGURA_ID = :largura, CARACTERISTICA_ALTURA_ID = :altura, CARACTERISTICA_COMPRIMENTO_ID = :comprimento
                       ${token ? ', TOKEN = :token' : ''}
                 WHERE ID = :id
            `, { type: QueryTypes.UPDATE, replacements: { ...valores, id: linha.ID } });
        } else {
            await db_principal.query(`
                INSERT INTO ${P()}_principal.integracao_datafrete
                       (EMPRESA_ID, ATIVO, URL, TOKEN, SKU_PRODUTO, CONSULTA_FRETE, CARACTERISTICA_UNIDADEMEDIDA,
                        CARACTERISTICA_LARGURA_ID, CARACTERISTICA_ALTURA_ID, CARACTERISTICA_COMPRIMENTO_ID)
                VALUES (:empresaId, :ativo, :url, :token, :sku, :ordem, :unidade, :largura, :altura, :comprimento)
            `, { type: QueryTypes.INSERT, replacements: valores });
        }

        const depois = await paraTela(empresaId);
        await auditoria.registrar(req, {
            ...LOG, registroId: Number(empresaId), acao: linha ? 'A' : 'I', descricao: `empresa ${empresaId}`,
            antes: linha ? paraLog(antes) : null,
            depois: paraLog(depois, token ? (antes.acesso_configurado ? 'alterado' : 'configurado') : ''),
        });
        if (dados.ativo === 'S') {
            await require('./integracoes').registrarAtivacao(req, Number(empresaId), 'datafrete')
                .catch((e) => console.error('Datafrete: falha ao registrar a ativação na loja:', e.message));
        }
        res.json({ message: 'Integração com a Datafrete salva.', data: depois });
    } catch (erro) {
        console.error('Erro em integracao_datafrete.salvar:', erro);
        res.status(500).json({ message: 'Erro ao salvar a integração com a Datafrete.' });
    }
};

/**
 * Testa com os dados da tela (os que não vieram usam os gravados): simula o frete de uma caixa de 1 kg e 20 cm de lado,
 * com preço R$ 100, da empresa para o próprio CEP. Não gera pedido nem grava nada no SAX.
 */
module.exports.testar = async function (req, res) {
    if (!await temPermissao(req, 'testar')) return semPermissao(res, 'testar a integração com a Datafrete', 'testar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const gravada = (await configuracao.daEmpresa(empresaId)) || {};
        const b = req.body || {};
        const conf = {
            url: (texto(b.url) || gravada.url || '').replace(/\/+$/, ''),
            token: texto(b.token) || gravada.token || '',
            ordem: texto(b.ordem) || gravada.ordem || 'MENOR_VALOR',
        };
        if (!/^https?:\/\/[^\s/]+/i.test(conf.url)) return res.json({ ok: false, motivo: 'Informe a URL de acesso (endereço completo, começando com https://).' });
        if (!conf.token) return res.json({ ok: false, motivo: 'Informe o token da Datafrete.' });
        const [empresa] = await db_principal.query(`SELECT CEP cep, CNPJ cnpj FROM ${P()}_principal.empresas WHERE FILIAL = :id`,
            { type: QueryTypes.SELECT, replacements: { id: Number(empresaId) } });
        if (!empresa || !/[1-9]/.test(String(empresa.cep || ''))) return res.json({ ok: false, motivo: 'A empresa está sem CEP no cadastro (ele é o CEP de origem do frete).' });
        const calculo = require('../../services/logistica/datafrete/calculo');
        const corpo = calculo.montarCorpo({
            token: conf.token, cepOrigem: empresa.cep, cepDestino: empresa.cep, documentoEmpresa: empresa.cnpj, documentoDestinatario: empresa.cnpj, ordem: conf.ordem,
            itens: [{ sku: 'TESTE-SAXWEB', qtd: 1, preco: 100, peso: 1, largura: 0.2, altura: 0.2, comprimento: 0.2, volume: 1 }],
        });
        let resposta;
        try {
            resposta = await http.calcular(conf, corpo);
        } catch (e) {
            if (e instanceof http.ErroDatafrete) return res.json({ ok: false, motivo: e.message });
            throw e;
        }
        let lido;
        try {
            lido = calculo.lerResposta(resposta.json);
        } catch (e) {
            return res.json({ ok: false, motivo: `Conectado, mas a resposta não trouxe uma cotação: ${http.mascarar(e.message, conf.token)}` });
        }
        res.json({ ok: true, opcoes: lido.opcoes.length, transportadoras: [...new Set(lido.opcoes.map((o) => o.transportador))].slice(0, 5) });
    } catch (erro) {
        console.error('Erro em integracao_datafrete.testar:', erro);
        res.status(500).json({ message: 'Erro ao testar a integração com a Datafrete.' });
    }
};

/** GET /datafrete/ativa — { ativa, empresas } (empresas com a integração ligada, para o botão "Cotar frete"). */
module.exports.ativa = async function (req, res) {
    try {
        const ativas = await configuracao.ativas();
        // VALOR_FRETE_CONSULTA_API (Parâmetros do sistema): S = o valor cotado vai também para o frete do pedido
        const [par] = ativas.length
            ? await db_principal.query(`SELECT VALOR_FRETE_CONSULTA_API v FROM ${P()}_principal.parametros LIMIT 1`, { type: QueryTypes.SELECT }).catch(() => [null])
            : [null];
        res.json({ ativa: ativas.length > 0, empresas: ativas.map((c) => c.empresaId), valor_no_frete: !par || par.v !== 'N' });
    } catch (erro) {
        console.error('Erro em integracao_datafrete.ativa:', erro);
        res.json({ ativa: false, empresas: [], valor_no_frete: true });
    }
};

/** GET /datafrete/caracteristicas — características cadastradas (código e descrição), em ordem alfabética. */
module.exports.caracteristicas = async function (req, res) {
    try {
        const linhas = await db_principal.query(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM ${P()}_publico.caracteristicas ORDER BY DESCRICAO`, { type: QueryTypes.SELECT });
        res.json({ data: linhas });
    } catch (erro) {
        console.error('Erro em integracao_datafrete.caracteristicas:', erro);
        res.status(500).json({ message: 'Erro ao carregar as características.' });
    }
};

/**
 * POST /datafrete/cotar — { empresa, empresa_escolhida, cliente, itens: [{ produto_id, quantidade, valor }] }
 * ou { ..., volumes: [{ peso, largura, altura, comprimento }], valor_volumes }.
 * 409 desligada / escolher_empresa (com `empresas`) / incompleta; 422 com `campos`; 404 sem opções; 502/503 Datafrete.
 */
module.exports.cotar = async function (req, res) {
    const b = req.body || {};
    try {
        const r = await cotacao.cotar({
            empresa: Number(b.empresa) || 0, empresaEscolhida: Number(b.empresa_escolhida) || 0, cliente: Number(b.cliente) || 0,
            itens: b.itens, volumes: b.volumes, valorVolumes: b.valor_volumes,
        });
        res.json(r);
    } catch (erro) {
        if (erro instanceof cotacao.ErroCotacao) {
            return res.status(erro.status).json({ message: erro.message, codigo: erro.codigo, campos: erro.campos, empresas: erro.empresas });
        }
        console.error('Erro em integracao_datafrete.cotar:', erro);
        res.status(500).json({ message: 'Erro ao cotar o frete na Datafrete.' });
    }
};
