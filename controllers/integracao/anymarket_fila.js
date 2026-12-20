const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/anymarket/configuracao');
const fila = require('../../services/integracao/anymarket/fila');
const retorno = require('../../services/integracao/anymarket/retorno');
const vinculos = require('../../services/integracao/anymarket/vinculos');

/*
 * Integração AnyMarket — fila de envio (estoque, preço, nota, XML, rastreio e cancelamento; decisões 1 e 11) e vínculos
 * de produto, grade, padronizado e transportadora com a AnyMarket (Mais ações > AnyMarket; decisão 12).
 * Pendências da tabela do desktop pendencias_integracao com API = 'ANYMARKET', da empresa (liberada ao usuário).
 *
 *   GET    /integracao/anymarket/empresa/:id/fila                 lista (situacao, objeto, busca, offset, limit)   1014.01 / 315.01
 *   POST   /integracao/anymarket/empresa/:id/fila/reenviar        { ids } envia agora, mesmo as esgotadas          433.50
 *   POST   /integracao/anymarket/empresa/:id/fila/enviar          varre o retorno e envia a fila da empresa         433.50
 *   POST   /integracao/anymarket/empresa/:id/fila/conferir        põe na fila estoque e preço de todos os ligados   433.50
 *   DELETE /integracao/anymarket/empresa/:id/fila                 { ids } exclui (tudo ou nada)                     433.52
 *   GET    /integracao/anymarket/vinculos/:tipo/:id               vínculos por empresa (produto|grade|padronizado)  1014.01 / 315.01
 *   PUT    /integracao/anymarket/vinculos/:tipo/:id               grava as empresas enviadas (tudo ou nada)         1014.03 / 315.03 / 433.50
 *   POST   /integracao/anymarket/vinculos/:tipo/:id/enviar        põe estoque e preço na fila (produto|grade)       433.50
 *   GET    /integracao/anymarket/transportadora/:id               códigos e estados da transportadora               1014.01 / 315.01
 *   PUT    /integracao/anymarket/transportadora/:id               grava códigos e estados                           1014.03 / 315.03 / 433.50
 */

const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações SAX';
const PERMISSOES = {
    consultar: { codigos: ['1014.01', '315.01'], caminho: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)` },
    enviar: { codigos: ['433.50'], caminho: `${CAMINHO_433} &gt; Marcar Integrar Objetos AnyMarket (433.50)` },
    excluir: { codigos: ['433.52'], caminho: `${CAMINHO_433} &gt; Marcar Excluir Pendências AnyMarket (433.52)` },
    vincular: { codigos: ['1014.03', '315.03', '433.50'], caminho: `${CAMINHO_1014} &gt; Marcar Alterar (1014.03) — ou ${CAMINHO_433} &gt; Marcar Integrar Objetos AnyMarket (433.50)` },
};
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const OCUPADA = 'A fila da AnyMarket está sendo enviada agora pela rotina automática. Tente de novo em instantes.';
const LOG = {
    tabela: 'pendencias_integracao', entidade: 'AnyMarket: pendência de envio',
    rotulos: { objeto: 'O que enviar', id_objeto: 'Código', resultado: 'Último resultado', tentativas: 'Tentativas' },
};

async function pode(req, tipo) {
    for (const c of PERMISSOES[tipo].codigos) if (await helper.verificarPermissao(c, req.userId)) return true;
    return false;
}
function semPermissao(res, acao, tipo) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${PERMISSOES[tipo].caminho}</small>`,
        permissao: PERMISSOES[tipo].codigos[0],
    });
}
async function empresaLiberada(req) {
    const id = req.params.id;
    return /^\d+$/.test(String(id)) && (await filiais.liberada(req, Number(id))) ? Number(id) : null;
}
const lerIds = (b) => [...new Set((Array.isArray(b && b.ids) ? b.ids : []).map(Number).filter((x) => x > 0))].slice(0, 500);
function erroInterno(res, onde, erro, mensagem) {
    console.error(`Erro em anymarket_fila.${onde}:`, erro && erro.message);
    res.status(500).json({ message: mensagem });
}

/** A empresa processa pela web? Senão 409 (a fila é do desktop). */
async function confDaWeb(res, empresa) {
    const conf = await configuracao.configuracao(empresa);
    if (!conf || !conf.ativo || conf.processadoPor !== 'WEB') {
        res.status(409).json({ message: 'A integração AnyMarket desta empresa está desligada ou é processada pelo SAX desktop: a fila é enviada por lá (Integrações SAX).' });
        return null;
    }
    return conf;
}

// ------------------------------------------------------------------------------------------------ fila

module.exports.listar = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar a fila da AnyMarket', 'consultar');
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        res.json(await fila.listar(empresa, req.query || {}));
    } catch (erro) { erroInterno(res, 'listar', erro, 'Erro ao consultar a fila da AnyMarket.'); }
};

module.exports.reenviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar as pendências da AnyMarket', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha as pendências a enviar.', erros: ['Escolha as pendências a enviar.'] });
        const linhas = await fila.linhasDaEmpresa(empresa, ids);
        if (linhas.length !== ids.length) return res.status(404).json({ message: 'Alguma pendência não existe mais (já foi enviada ou excluída). Atualize a lista: nada foi enviado.' });
        const fora = linhas.filter((l) => !fila.OBJETOS_WEB.includes(l.objeto));
        if (fora.length) {
            const etapa2 = fora.every((l) => fila.OBJETOS_ETAPA_2.includes(l.objeto));
            return res.status(409).json({
                message: `Nada foi enviado: ${fora.length} pendência(s) (${[...new Set(fora.map((l) => fila.NOMES_OBJETO[l.objeto] || l.objeto))].join(', ')}) ${etapa2 ? 'são do catálogo (produto, grade, fotos, marca...), que o SAX Web ainda não envia à AnyMarket' : 'não são enviadas pela integração AnyMarket'}. Desmarque-as.`,
                ids: fora.map((l) => l.id),
            });
        }
        if (!await confDaWeb(res, empresa)) return;
        const r = await fila.processar({ empresaId: empresa, ids, manual: true, req });
        if (r.ocupado) return res.status(409).json({ message: OCUPADA });
        await auditoria.logDesktop(req, '5', `PENDENCIAS ANYMARKET REENVIADAS PELO SAX WEB (EMPRESA ${empresa}): ${ids.join(',')} - ${r.enviadas} ENVIADA(S), ${r.erros} COM ERRO`.slice(0, 1000)).catch(() => {});
        res.json({ message: `${r.enviadas} de ${r.processadas} pendência(s) enviada(s).`, ...r });
    } catch (erro) { erroInterno(res, 'reenviar', erro, 'Erro ao enviar as pendências da AnyMarket.'); }
};

module.exports.enviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar a fila da AnyMarket', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        const v = await retorno.varrer(conf);
        const r = await fila.processar({ empresaId: empresa, req });
        if (r.ocupado) return res.status(409).json({ message: OCUPADA });
        res.json({ message: `${r.enviadas} enviada(s), ${r.erros} com erro${r.processadas ? '' : ' (nada a enviar agora)'}.`, varredura: v, ...r });
    } catch (erro) { erroInterno(res, 'enviar', erro, 'Erro ao enviar a fila da AnyMarket.'); }
};

module.exports.conferir = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar o estoque e o preço à AnyMarket', 'enviar');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await confDaWeb(res, empresa);
        if (!conf) return;
        const r = await fila.conferir(conf);
        await auditoria.logDesktop(req, '5', `ANYMARKET: ESTOQUE E PRECO DE TODOS OS PRODUTOS POSTOS NA FILA PELO SAX WEB (EMPRESA ${empresa}): ${r.estoque} ESTOQUE(S), ${r.preco} PRECO(S)`).catch(() => {});
        res.json({ message: `${r.estoque} estoque(s) e ${r.preco} preço(s) na fila: a AnyMarket recebe nos próximos minutos.`, ...r });
    } catch (erro) { erroInterno(res, 'conferir', erro, 'Erro ao pôr o estoque e o preço na fila.'); }
};

module.exports.excluir = async function (req, res) {
    if (!await pode(req, 'excluir')) return semPermissao(res, 'excluir pendências da AnyMarket', 'excluir');
    try {
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const ids = lerIds(req.body);
        if (!ids.length) return res.status(422).json({ message: 'Escolha as pendências a excluir.', erros: ['Escolha as pendências a excluir.'] });
        const linhas = await fila.linhasDaEmpresa(empresa, ids);
        if (linhas.length !== ids.length) return res.status(404).json({ message: 'Alguma pendência não existe mais (já foi enviada ou excluída). Atualize a lista: nada foi excluído.' });
        await fila.excluir(linhas);
        for (const l of linhas) {
            await auditoria.registrar(req, {
                ...LOG, registroId: Number(l.id), acao: 'E', depois: null, descricao: `empresa ${empresa}: ${fila.NOMES_OBJETO[l.objeto] || l.objeto} ${l.id_objeto} excluída da fila`,
                antes: { objeto: fila.NOMES_OBJETO[l.objeto] || l.objeto, id_objeto: Number(l.id_objeto), resultado: l.resultado || '', tentativas: fila.tentativasDe(l) },
            });
        }
        res.json({ message: `${linhas.length} pendência(s) excluída(s).` });
    } catch (erro) { erroInterno(res, 'excluir', erro, 'Erro ao excluir as pendências da AnyMarket.'); }
};

// ------------------------------------------------------------------------------------------------ vínculos

function tipoDe(req, res) {
    const tipo = String(req.params.tipo || '').toLowerCase();
    if (!vinculos.TIPOS[tipo]) { res.status(404).json({ message: 'Tipo inválido: use produto, grade ou padronizado.' }); return null; }
    if (!/^\d+$/.test(String(req.params.id || '')) || !(Number(req.params.id) > 0)) {
        res.status(422).json({ message: 'Código inválido.', erros: ['Código inválido.'] });
        return null;
    }
    return tipo;
}

/** Empresas com a integração liberadas ao usuário. */
async function empresasLiberadas(req, transaction = null) {
    const lista = await vinculos.empresasDaIntegracao(transaction);
    const saida = [];
    for (const e of lista) if (await filiais.liberada(req, e.empresa)) saida.push(e);
    return saida;
}

async function montarResposta(tipo, reg, empresas) {
    const mapa = await vinculos.vinculos(tipo, reg.codigo, empresas.map((e) => e.empresa));
    return {
        tipo, id: Number(reg.codigo), descricao: reg.descricao || '', ativo: reg.ativo,
        ...(tipo === 'produto' ? { grade: Number(reg.grade) || null } : {}),
        empresas: empresas.map((e) => ({
            empresa_id: e.empresa, empresa_nome: e.nome, integracao_ativa: e.ativo ? 'S' : 'N', processado_por: e.processado_por,
            ...mapa.get(e.empresa),
        })),
    };
}

module.exports.vinculos = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar o vínculo com a AnyMarket', 'consultar');
        const tipo = tipoDe(req, res);
        if (!tipo) return;
        const reg = await vinculos.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${req.params.id} não foi encontrad${tipo === 'grade' ? 'a' : 'o'}.` });
        res.json({ ...(await montarResposta(tipo, reg, await empresasLiberadas(req))), pode_alterar: await pode(req, 'vincular'), pode_enviar: await pode(req, 'enviar') });
    } catch (erro) { erroInterno(res, 'vinculos', erro, 'Erro ao consultar o vínculo com a AnyMarket.'); }
};

module.exports.salvarVinculos = async function (req, res) {
    if (!await pode(req, 'vincular')) return semPermissao(res, 'alterar o vínculo com a AnyMarket', 'vincular');
    try {
        const tipo = tipoDe(req, res);
        if (!tipo) return;
        const reg = await vinculos.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${req.params.id} não foi encontrad${tipo === 'grade' ? 'a' : 'o'}.` });
        const liberadas = await empresasLiberadas(req);
        if (!liberadas.length) return res.status(409).json({ message: 'Nenhuma empresa liberada para você tem a integração AnyMarket (Parâmetros > Integrações > AnyMarket).' });
        const { empresas, erros } = vinculos.validar(tipo, req.body || {}, liberadas.map((e) => e.empresa));
        if (erros.length) return res.status(422).json({ message: `Corrija antes de gravar:<br>${erros.join('<br>')}`, erros });
        const usados = await vinculos.codigosEmUso(tipo, reg.codigo, empresas);
        if (usados.length) {
            const lista = usados.map((u) => `Empresa ${u.empresa}: o código ${u.codigo} já é d${tipo === 'grade' ? 'a grade' : 'o ' + tipo} ${u.registro}${u.descricao ? ` (${u.descricao})` : ''}`);
            return res.status(422).json({ message: `Código da AnyMarket já usado por outro registro na mesma empresa (cada código aponta para um só ${tipo} do SAX):<br>${lista.join('<br>')}`, erros: lista, usados });
        }
        const nomes = new Map(liberadas.map((e) => [e.empresa, e.nome]));
        const ids = empresas.map((e) => e.empresa);
        const antes = await vinculos.vinculos(tipo, reg.codigo, ids);
        const db = require('../../databases/sq_principal');
        await db.transaction(async (t) => vinculos.gravar(tipo, reg.codigo, empresas, t));
        const depois = await vinculos.vinculos(tipo, reg.codigo, ids);
        const a = vinculos.paraLog(antes, nomes);
        const d = vinculos.paraLog(depois, nomes);
        const T = vinculos.TIPOS[tipo];
        await auditoria.registrar(req, {
            tabela: T.tabelaLog, entidade: T.entidade, registroId: Number(reg.codigo), acao: 'A', antes: a.valores, depois: d.valores, rotulos: { ...a.rotulos, ...d.rotulos },
            descricao: `${reg.descricao || reg.codigo}: vínculo com a AnyMarket`,
        });
        res.json({ message: 'Vínculo com a AnyMarket gravado.', ...(await montarResposta(tipo, reg, liberadas)) });
    } catch (erro) { erroInterno(res, 'salvarVinculos', erro, 'Erro ao gravar o vínculo com a AnyMarket.'); }
};

/**
 * "Enviar agora" (Mais ações > AnyMarket): põe na fila o estoque e o preço do produto (ou de cada variação da grade)
 * em cada empresa liberada, com a integração ligada e em que o produto está marcado. Nas empresas processadas pelo SAX
 * desktop a pendência fica para ele, como sempre.
 */
module.exports.enviarVinculo = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar à AnyMarket', 'enviar');
    try {
        const tipo = tipoDe(req, res);
        if (!tipo) return;
        if (tipo === 'padronizado') return res.status(422).json({ message: 'O padronizado (kit) não tem estoque nem preço enviados à AnyMarket pelo SAX Web: ele só é usado para ler os itens dos pedidos.', erros: ['Tipo não enviado.'] });
        const reg = await vinculos.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${req.params.id} não foi encontrad${tipo === 'grade' ? 'a' : 'o'}.` });
        const { QueryTypes } = require('sequelize');
        const B = (n) => require('../../utils/banco_empresa').banco(n);
        const produtos = tipo === 'produto' ? [Number(reg.codigo)] : (await require('../../databases/sq_principal').query(`SELECT CODIGO AS c FROM ${B('publico')}.cad_prod WHERE GRADE = :g AND IFNULL(ATIVO, 'S') <> 'N'`,
            { type: QueryTypes.SELECT, replacements: { g: Number(reg.codigo) } })).map((l) => Number(l.c));
        const liberadas = (await empresasLiberadas(req)).filter((e) => e.ativo);
        if (!liberadas.length) return res.status(409).json({ message: 'Nenhuma empresa liberada para você tem a integração AnyMarket ligada (Parâmetros > Integrações > AnyMarket).' });
        const enviadas = [];
        for (const e of liberadas) {
            const ligados = [...(await require('../../services/integracao/anymarket/estoque').ligados(e.empresa, produtos)).keys()];
            if (!ligados.length) continue;
            const conf = await configuracao.configuracao(e.empresa);
            const r = await fila.enfileirarProdutos(conf, ligados);
            enviadas.push({ empresa: e.empresa, produtos: ligados.length, estoque: r.estoque, preco: r.preco, por: e.processado_por });
        }
        if (!enviadas.length) {
            return res.status(409).json({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${reg.codigo} não está marcad${tipo === 'grade' ? 'a' : 'o'} para a AnyMarket em nenhuma empresa liberada para você. Marque em Mais ações > AnyMarket.` });
        }
        await auditoria.logDesktop(req, '5', `ANYMARKET: ${tipo.toUpperCase()} ${reg.codigo} POSTO NA FILA PELO SAX WEB (EMPRESA(S) ${enviadas.map((e) => e.empresa).join(',')})`).catch(() => {});
        const desktop = enviadas.filter((e) => e.por === 'DESKTOP').map((e) => e.empresa);
        res.json({
            message: `Estoque e preço d${tipo === 'grade' ? 'a grade' : 'o produto'} ${reg.codigo} na fila da AnyMarket da(s) empresa(s) ${enviadas.map((e) => e.empresa).join(', ')}: vão à AnyMarket nos próximos minutos${desktop.length ? ` (empresa(s) ${desktop.join(', ')}: pelo SAX desktop)` : ''}.`,
            empresas: enviadas,
        });
    } catch (erro) { erroInterno(res, 'enviarVinculo', erro, 'Erro ao pôr na fila da AnyMarket.'); }
};

// ------------------------------------------------------------------------------------------------ transportadora

async function fornecedorDe(req, res) {
    if (!/^\d+$/.test(String(req.params.id || '')) || !(Number(req.params.id) > 0)) {
        res.status(422).json({ message: 'Código inválido.', erros: ['Código inválido.'] });
        return null;
    }
    const { QueryTypes } = require('sequelize');
    const B = (n) => require('../../utils/banco_empresa').banco(n);
    const [f] = await require('../../databases/sq_principal').query(`SELECT CODIGO AS codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) AS nome
        FROM ${B('publico')}.cad_forn WHERE CODIGO = :id`, { type: QueryTypes.SELECT, replacements: { id: Number(req.params.id) } });
    if (!f) res.status(404).json({ message: `Fornecedor ${req.params.id} não foi encontrado.` });
    return f || null;
}

module.exports.transportadora = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar o vínculo com a AnyMarket', 'consultar');
        const f = await fornecedorDe(req, res);
        if (!f) return;
        res.json({ fornecedor_id: Number(f.codigo), nome: f.nome || '', ...(await vinculos.transportadora(f.codigo)), pode_alterar: await pode(req, 'vincular') });
    } catch (erro) { erroInterno(res, 'transportadora', erro, 'Erro ao consultar o vínculo da transportadora com a AnyMarket.'); }
};

module.exports.salvarTransportadora = async function (req, res) {
    if (!await pode(req, 'vincular')) return semPermissao(res, 'alterar o vínculo com a AnyMarket', 'vincular');
    try {
        const f = await fornecedorDe(req, res);
        if (!f) return;
        const dados = vinculos.validarTransportadora(req.body || {});
        if (dados.erros.length) return res.status(422).json({ message: `Corrija antes de gravar:<br>${dados.erros.join('<br>')}`, erros: dados.erros });
        const usados = await vinculos.codigosTransportadoraEmUso(f.codigo, dados.codigos);
        if (usados.length) {
            const lista = usados.map((u) => `O código ${u.codigo} já é da transportadora ${u.fornecedor}${u.nome ? ` (${u.nome})` : ''}`);
            return res.status(422).json({ message: `Código da AnyMarket já usado por outra transportadora (cada forma de envio aponta para uma só transportadora):<br>${lista.join('<br>')}`, erros: lista, usados });
        }
        const antes = await vinculos.transportadora(f.codigo);
        await require('../../databases/sq_principal').transaction(async (t) => vinculos.gravarTransportadora(f.codigo, dados, t));
        const depois = await vinculos.transportadora(f.codigo);
        const plano = (v) => ({ anymarket_codigos: v.codigos.join(', '), anymarket_estados: v.estados.join(', ') });
        await auditoria.registrar(req, {
            tabela: 'cad_forn', entidade: 'Fornecedor', registroId: Number(f.codigo), acao: 'A', antes: plano(antes), depois: plano(depois),
            rotulos: { anymarket_codigos: 'AnyMarket: códigos da transportadora', anymarket_estados: 'AnyMarket: estados atendidos' },
            descricao: `${f.nome || f.codigo}: vínculo da transportadora com a AnyMarket`,
        });
        res.json({ message: 'Vínculo da transportadora com a AnyMarket gravado.', fornecedor_id: Number(f.codigo), nome: f.nome || '', ...depois });
    } catch (erro) { erroInterno(res, 'salvarTransportadora', erro, 'Erro ao gravar o vínculo da transportadora com a AnyMarket.'); }
};

module.exports.PERMISSOES = PERMISSOES;
