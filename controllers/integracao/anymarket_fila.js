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
 *   POST   /integracao/anymarket/vinculos/:tipo/:id/enviar        põe cadastro, fotos, estoque e preço na fila      433.50
 *   POST   /integracao/anymarket/vinculos/:tipo/:id/ligar         liga a um produto que já está na AnyMarket        1014.03 / 315.03 / 433.50
 *   GET    /integracao/anymarket/empresa/:id/produtos             consulta os produtos da AnyMarket (uma página)    1014.01 / 315.01
 *   GET    /integracao/anymarket/transportadora/:id               códigos e estados da transportadora               1014.01 / 315.01
 *   PUT    /integracao/anymarket/transportadora/:id               grava códigos e estados                           1014.03 / 315.03 / 433.50
 */

const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech';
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
        res.status(409).json({ message: 'A integração AnyMarket desta empresa está desligada ou é processada pelo MaestriaTech desktop: a fila é enviada por lá (Integrações MaestriaTech).' });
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
            return res.status(409).json({
                message: `Nada foi enviado: ${fora.length} pendência(s) (${[...new Set(fora.map((l) => fila.NOMES_OBJETO[l.objeto] || l.objeto))].join(', ')}) não são enviadas pela integração AnyMarket. Desmarque-as.`,
                ids: fora.map((l) => l.id),
            });
        }
        if (!await confDaWeb(res, empresa)) return;
        const r = await fila.processar({ empresaId: empresa, ids, manual: true, req });
        if (r.ocupado) return res.status(409).json({ message: OCUPADA });
        await auditoria.logDesktop(req, '5', `PENDENCIAS ANYMARKET REENVIADAS PELO MaestriaTech (EMPRESA ${empresa}): ${ids.join(',')} - ${r.enviadas} ENVIADA(S), ${r.erros} COM ERRO`.slice(0, 1000)).catch(() => {});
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
        await auditoria.logDesktop(req, '5', `ANYMARKET: ESTOQUE E PRECO DE TODOS OS PRODUTOS POSTOS NA FILA PELO MaestriaTech (EMPRESA ${empresa}): ${r.estoque} ESTOQUE(S), ${r.preco} PRECO(S)`).catch(() => {});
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
            return res.status(422).json({ message: `Código da AnyMarket já usado por outro registro na mesma empresa (cada código aponta para um só ${tipo} do MaestriaTech):<br>${lista.join('<br>')}`, erros: lista, usados });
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
 * "Enviar agora" (Mais ações > AnyMarket): põe na fila o cadastro e as fotos (PRODUTO e FOTO_PRODUTO, ou GRADE e
 * FOTO_GRADE, com "Enviar o catálogo" ligado na integração) e o estoque e o preço do produto (ou de cada variação da
 * grade) em cada empresa liberada, com a integração ligada e em que o produto/grade está marcado. Nas empresas
 * processadas pelo SAX desktop a pendência fica para ele, como sempre.
 */
module.exports.enviarVinculo = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar à AnyMarket', 'enviar');
    try {
        const tipo = tipoDe(req, res);
        if (!tipo) return;
        if (tipo === 'padronizado') return res.status(422).json({ message: 'O padronizado (kit) não tem estoque nem preço enviados à AnyMarket pelo MaestriaTech: ele só é usado para ler os itens dos pedidos.', erros: ['Tipo não enviado.'] });
        const reg = await vinculos.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${req.params.id} não foi encontrad${tipo === 'grade' ? 'a' : 'o'}.` });
        const { QueryTypes } = require('sequelize');
        const B = (n) => require('../../utils/banco_empresa').banco(n);
        const produtos = tipo === 'produto' ? [Number(reg.codigo)] : (await require('../../databases/sq_principal').query(`SELECT CODIGO AS c FROM ${B('publico')}.cad_prod WHERE GRADE = :g AND IFNULL(ATIVO, 'S') <> 'N'`,
            { type: QueryTypes.SELECT, replacements: { g: Number(reg.codigo) } })).map((l) => Number(l.c));
        const liberadas = (await empresasLiberadas(req)).filter((e) => e.ativo);
        if (!liberadas.length) return res.status(409).json({ message: 'Nenhuma empresa liberada para você tem a integração AnyMarket ligada (Parâmetros > Integrações > AnyMarket).' });
        const dadosCatalogo = require('../../services/integracao/anymarket/catalogo_dados');
        const enviadas = [];
        for (const e of liberadas) {
            const conf = await configuracao.configuracao(e.empresa);
            let catalogo = false;
            if (conf && conf.integrarProduto) {
                const marcacao = await dadosCatalogo.filial(tipo, e.empresa, reg.codigo);
                if (marcacao && marcacao.integrar === 'S') {
                    const [cadastro, foto] = tipo === 'grade' ? ['GRADE', 'FOTO_GRADE'] : ['PRODUTO', 'FOTO_PRODUTO'];
                    await dadosCatalogo.enfileirar(e.empresa, cadastro, reg.codigo);
                    await dadosCatalogo.enfileirar(e.empresa, foto, reg.codigo);
                    catalogo = true;
                }
            }
            const ligados = [...(await require('../../services/integracao/anymarket/estoque').ligados(e.empresa, produtos)).keys()];
            if (!ligados.length && !catalogo) continue;
            const r = ligados.length ? await fila.enfileirarProdutos(conf, ligados) : { estoque: 0, preco: 0 };
            enviadas.push({ empresa: e.empresa, produtos: ligados.length, catalogo, estoque: r.estoque, preco: r.preco, por: e.processado_por });
        }
        if (!enviadas.length) {
            return res.status(409).json({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${reg.codigo} não está marcad${tipo === 'grade' ? 'a' : 'o'} para a AnyMarket em nenhuma empresa liberada para você. Marque em Mais ações > AnyMarket.` });
        }
        await auditoria.logDesktop(req, '5', `ANYMARKET: ${tipo.toUpperCase()} ${reg.codigo} POSTO NA FILA PELO MaestriaTech (EMPRESA(S) ${enviadas.map((e) => e.empresa).join(',')})`).catch(() => {});
        const desktop = enviadas.filter((e) => e.por === 'DESKTOP').map((e) => e.empresa);
        res.json({
            message: `${enviadas.some((e) => e.catalogo) ? 'Cadastro, fotos, estoque e preço' : 'Estoque e preço'} d${tipo === 'grade' ? 'a grade' : 'o produto'} ${reg.codigo} na fila da AnyMarket da(s) empresa(s) ${enviadas.map((e) => e.empresa).join(', ')}: vão à AnyMarket nos próximos minutos${desktop.length ? ` (empresa(s) ${desktop.join(', ')}: pelo MaestriaTech desktop)` : ''}.`,
            empresas: enviadas,
        });
    } catch (erro) { erroInterno(res, 'enviarVinculo', erro, 'Erro ao pôr na fila da AnyMarket.'); }
};

// ------------------------------------------------------------------------------------------------ consulta e ligação (decisão 18)

/** Cliente da AnyMarket da empresa (com o acesso configurado) ou null com a resposta já enviada. */
async function clienteDaEmpresa(res, empresa) {
    const conf = await configuracao.configuracao(empresa);
    if (!conf || !configuracao.acessoCompleto(conf)) {
        res.status(409).json({ message: 'A integração AnyMarket desta empresa não tem o acesso configurado (Parâmetros > Integrações > AnyMarket).' });
        return null;
    }
    return { conf, http: require('../../services/integracao/anymarket/cliente_http').criarCliente(conf, { origem: 'tela' }) };
}

function erroAnyMarket(res, erro, onde, mensagem) {
    const { ErroAnyMarket } = require('../../services/integracao/anymarket/cliente_http');
    if (erro instanceof ErroAnyMarket) return res.status(502).json({ message: `A AnyMarket não respondeu como esperado: ${erro.message}.` });
    return erroInterno(res, onde, erro, mensagem);
}

/** Produtos e grades do SAX ligados aos SKUs/produtos da página (mesma empresa). */
async function ligacoesNoSax(empresa, pagina) {
    const { QueryTypes } = require('sequelize');
    const B = (n) => require('../../utils/banco_empresa').banco(n);
    const db = require('../../databases/sq_principal');
    const partners = [...new Set(pagina.flatMap((p) => p.skus.map((x) => x.partner_id)).filter(Boolean))];
    const skuIds = [...new Set(pagina.flatMap((p) => p.skus.map((x) => String(x.id))))];
    const produtoIds = pagina.map((p) => String(p.id));
    const porCodigo = new Map();
    if (partners.length || skuIds.length) {
        const linhas = await db.query(`SELECT i.PRODUTO_ID AS produto, TRIM(i.ANYMARKET_ID) AS codigo, IFNULL(i.TIPO_CODIGO, 'ID') AS tipo, TRIM(p.DESCRICAO) AS descricao
              FROM ${B('publico')}.produto_anymarket_ids i LEFT JOIN ${B('publico')}.cad_prod p ON p.CODIGO = i.PRODUTO_ID
             WHERE i.EMPRESA_ID = :empresa AND ((IFNULL(i.TIPO_CODIGO, 'ID') = 'SKU' AND TRIM(i.ANYMARKET_ID) IN (:partners)) OR (IFNULL(i.TIPO_CODIGO, 'ID') = 'ID' AND TRIM(i.ANYMARKET_ID) IN (:skuIds)))`,
        { type: QueryTypes.SELECT, replacements: { empresa, partners: partners.length ? partners : [''], skuIds: skuIds.length ? skuIds : [''] } });
        linhas.forEach((l) => porCodigo.set(`${l.tipo}:${l.codigo}`, { produto_id: Number(l.produto), descricao: l.descricao || '' }));
    }
    const grades = new Map();
    if (produtoIds.length) {
        const linhas = await db.query(`SELECT i.GRADE_ID AS grade, TRIM(i.ANYMARKET_ID) AS codigo, TRIM(g.DESCRICAO) AS descricao FROM ${B('publico')}.grade_anymarket_ids i
              LEFT JOIN ${B('publico')}.grades g ON g.CODIGO = i.GRADE_ID WHERE i.EMPRESA_ID = :empresa AND IFNULL(i.TIPO_CODIGO, 'ID') = 'ID' AND TRIM(i.ANYMARKET_ID) IN (:ids)`,
        { type: QueryTypes.SELECT, replacements: { empresa, ids: produtoIds } });
        linhas.forEach((l) => grades.set(l.codigo, { grade_id: Number(l.grade), descricao: l.descricao || '' }));
    }
    // Sugestão: partnerId numérico igual ao código de um produto do SAX (o desktop cadastrava o SKU com o código do produto)
    const numericos = partners.filter((x) => /^\d{1,10}$/.test(x)).map(Number);
    const existentes = new Map();
    if (numericos.length) {
        const linhas = await db.query(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao, IFNULL(GRADE, 0) AS grade FROM ${B('publico')}.cad_prod WHERE CODIGO IN (:lista)`,
            { type: QueryTypes.SELECT, replacements: { lista: numericos } });
        linhas.forEach((l) => existentes.set(String(l.codigo), { produto_id: Number(l.codigo), descricao: l.descricao || '', grade_id: Number(l.grade) || null }));
    }
    return pagina.map((p) => ({
        ...p,
        grade_sax: grades.get(String(p.id)) || null,
        skus: p.skus.map((x) => {
            const ligado = porCodigo.get(`ID:${x.id}`) || porCodigo.get(`SKU:${x.partner_id}`) || null;
            return { ...x, produto_sax: ligado, sugestao_sax: ligado ? null : (existentes.get(x.partner_id) || null) };
        }),
    }));
}

/**
 * Consulta dos produtos da AnyMarket (decisão 18): uma página por chamada (offset/limit até 100), filtro pelo SKU
 * (partnerId, feito pela AnyMarket) e busca no título dentro da página. Cada SKU volta com o produto do SAX ligado a ele
 * na empresa (ou a sugestão pelo código), para ligar com um clique.
 */
module.exports.produtosAnyMarket = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar os produtos da AnyMarket', 'consultar');
        const empresa = await empresaLiberada(req);
        if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
        const c = await clienteDaEmpresa(res, empresa);
        if (!c) return;
        const catalogo = require('../../services/integracao/anymarket/catalogo').criarCatalogo(c.conf, c.http);
        const q = req.query || {};
        const r = await catalogo.consultarProdutos({ busca: q.busca, sku: q.sku, offset: q.offset, limit: q.limit });
        res.json({ ...r, data: await ligacoesNoSax(empresa, r.data) });
    } catch (erro) { erroAnyMarket(res, erro, 'produtosAnyMarket', 'Erro ao consultar os produtos da AnyMarket.'); }
};

/**
 * Liga o produto (ou a grade) do SAX a um produto que já está na AnyMarket: confere na AnyMarket, grava os códigos
 * (produto: partnerId do SKU como SKU e o id do SKU como ID; grade: id do produto como ID e cada variação pelo partnerId
 * do SKU) e marca o registro para a AnyMarket na empresa. Recusa código já ligado a outro registro (422).
 * Corpo: { empresa_id, produto_anymarket_id, sku_id (produto, quando o produto da AnyMarket tem mais de um SKU) }.
 */
module.exports.ligar = async function (req, res) {
    if (!await pode(req, 'vincular')) return semPermissao(res, 'ligar o cadastro a um produto da AnyMarket', 'vincular');
    try {
        const tipo = tipoDe(req, res);
        if (!tipo) return;
        if (tipo === 'padronizado') return res.status(422).json({ message: 'O padronizado (kit) é ligado pelos códigos em Mais ações > AnyMarket.', erros: ['Tipo não ligado por aqui.'] });
        const reg = await vinculos.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: `${vinculos.ARTIGO[tipo].replace(/^./, (c) => c.toUpperCase())} ${req.params.id} não foi encontrad${tipo === 'grade' ? 'a' : 'o'}.` });
        const b = req.body || {};
        const empresa = Number(b.empresa_id ?? b.empresa);
        const produtoId = Number(b.produto_anymarket_id);
        const erros = [];
        if (!(empresa > 0)) erros.push('Escolha a empresa.');
        if (!Number.isInteger(produtoId) || produtoId <= 0) erros.push('Informe o produto da AnyMarket.');
        if (erros.length) return res.status(422).json({ message: erros.join(' '), erros });
        const liberadas = await empresasLiberadas(req);
        if (!liberadas.some((e) => e.empresa === empresa)) return res.status(404).json({ message: NAO_LIBERADA });
        const c = await clienteDaEmpresa(res, empresa);
        if (!c) return;
        let produto;
        try { produto = await c.http.chamar('GET', `products/${produtoId}`); } catch (e) {
            if (Number(e.status) === 404) return res.status(422).json({ message: `O produto ${produtoId} não existe na AnyMarket desta empresa.`, erros: ['Produto não encontrado na AnyMarket.'] });
            throw e;
        }
        const skus = (produto && produto.skus) || [];
        const atual = (await vinculos.vinculos(tipo, reg.codigo, [empresa])).get(empresa);
        const base = { empresa, integrar: 'S', prazo_adicional: atual.prazo_adicional, controle_preco: atual.controle_preco, atualizar_cadastro: atual.atualizar_cadastro };
        const gravacoes = []; // [{ tipo, codigo, item }]
        const detalhes = { skus_ligados: 0, variacoes_sem_sku: [], skus_sem_variacao: [] };
        if (tipo === 'produto') {
            const sku = b.sku_id ? skus.find((x) => Number(x.id) === Number(b.sku_id)) : (skus.length === 1 ? skus[0] : null);
            if (!sku) return res.status(422).json({ message: b.sku_id ? `O SKU ${b.sku_id} não é do produto ${produtoId} da AnyMarket.` : `O produto ${produtoId} da AnyMarket tem ${skus.length} SKUs: escolha o SKU.`, erros: ['Escolha o SKU.'], skus: skus.map((x) => ({ id: x.id, partner_id: x.partnerId, titulo: x.title })) });
            if (!String(sku.partnerId || '').trim()) return res.status(422).json({ message: `O SKU ${sku.id} não tem o código do parceiro (partnerId) na AnyMarket: preencha-o no painel da AnyMarket antes de ligar.`, erros: ['SKU sem partnerId.'] });
            gravacoes.push({ tipo, codigo: reg.codigo, item: { ...base, codigos: [{ codigo: String(sku.partnerId).trim(), tipo: 'SKU' }, { codigo: String(sku.id), tipo: 'ID' }] } });
            detalhes.skus_ligados = 1;
        } else {
            gravacoes.push({ tipo, codigo: reg.codigo, item: { ...base, codigos: [{ codigo: String(produtoId), tipo: 'ID' }] } });
            const { QueryTypes } = require('sequelize');
            const B = (n) => require('../../utils/banco_empresa').banco(n);
            const variantes = await require('../../databases/sq_principal').query(`SELECT CODIGO AS codigo FROM ${B('publico')}.cad_prod WHERE GRADE = :g ORDER BY CODIGO`,
                { type: QueryTypes.SELECT, replacements: { g: Number(reg.codigo) } });
            const dadosCatalogo = require('../../services/integracao/anymarket/catalogo_dados');
            const usadosSkus = new Set();
            for (const v of variantes) {
                const codigos = await dadosCatalogo.codigos('produto', empresa, v.codigo);
                const partner = codigos.skus[0] || String(v.codigo);
                const sku = skus.find((x) => String(x.partnerId || '').trim() === partner) || skus.find((x) => codigos.ids.includes(String(x.id)));
                if (!sku) { detalhes.variacoes_sem_sku.push(Number(v.codigo)); continue; }
                usadosSkus.add(sku.id);
                const va = (await vinculos.vinculos('produto', v.codigo, [empresa])).get(empresa);
                gravacoes.push({
                    tipo: 'produto', codigo: Number(v.codigo),
                    item: { empresa, integrar: 'S', prazo_adicional: va.integrar === 'S' ? va.prazo_adicional : base.prazo_adicional, controle_preco: va.integrar === 'S' ? va.controle_preco : base.controle_preco, atualizar_cadastro: va.atualizar_cadastro, codigos: [{ codigo: String(sku.partnerId || partner).trim(), tipo: 'SKU' }, { codigo: String(sku.id), tipo: 'ID' }] },
                });
                detalhes.skus_ligados += 1;
            }
            detalhes.skus_sem_variacao = skus.filter((x) => !usadosSkus.has(x.id)).map((x) => String(x.partnerId || x.id));
            if (!detalhes.skus_ligados && skus.length) {
                return res.status(422).json({ message: `Nenhum SKU do produto ${produtoId} da AnyMarket tem o código (partnerId) de uma variação da grade ${reg.codigo}. Grave os códigos das variações em Produtos > Mais ações > AnyMarket ou ajuste o partnerId no painel da AnyMarket.`, erros: ['Nenhuma variação ligada.'], ...detalhes });
            }
        }
        const problemas = [];
        for (const g of gravacoes) {
            const v = vinculos.validar(g.tipo, { empresas: [{ ...g.item, empresa_id: empresa }] }, [empresa]);
            problemas.push(...v.erros.map((e) => (g.tipo === tipo && g.codigo === reg.codigo ? e : `Variação ${g.codigo}: ${e}`)));
            const usados = await vinculos.codigosEmUso(g.tipo, g.codigo, [g.item]);
            usados.forEach((u) => problemas.push(`Empresa ${u.empresa}: o código ${u.codigo} já é d${g.tipo === 'grade' ? 'a grade' : 'o produto'} ${u.registro}${u.descricao ? ` (${u.descricao})` : ''}`));
        }
        if (problemas.length) return res.status(422).json({ message: `Nada foi ligado:<br>${problemas.join('<br>')}`, erros: problemas });
        const nomes = new Map(liberadas.map((e) => [e.empresa, e.nome]));
        const antes = await vinculos.vinculos(tipo, reg.codigo, [empresa]);
        await require('../../databases/sq_principal').transaction(async (t) => {
            for (const g of gravacoes) await vinculos.gravar(g.tipo, g.codigo, [g.item], t);
        });
        const depois = await vinculos.vinculos(tipo, reg.codigo, [empresa]);
        const a = vinculos.paraLog(antes, nomes);
        const d = vinculos.paraLog(depois, nomes);
        const T = vinculos.TIPOS[tipo];
        await auditoria.registrar(req, {
            tabela: T.tabelaLog, entidade: T.entidade, registroId: Number(reg.codigo), acao: 'A', antes: a.valores, depois: d.valores, rotulos: { ...a.rotulos, ...d.rotulos },
            descricao: `${reg.descricao || reg.codigo}: ligado ao produto ${produtoId} da AnyMarket${tipo === 'grade' ? ` (${detalhes.skus_ligados} variação(ões))` : ''}`,
        });
        res.json({
            message: `${vinculos.ARTIGO[tipo].replace(/^./, (x) => x.toUpperCase())} ${reg.codigo} foi ligad${tipo === 'grade' ? 'a' : 'o'} ao produto ${produtoId} da AnyMarket${tipo === 'grade' ? ` (${detalhes.skus_ligados} variação(ões) ligada(s)${detalhes.variacoes_sem_sku.length ? `; sem SKU na AnyMarket: ${detalhes.variacoes_sem_sku.join(', ')}` : ''})` : ''}.`,
            ...detalhes, ...(await montarResposta(tipo, reg, liberadas)),
        });
    } catch (erro) { erroAnyMarket(res, erro, 'ligar', 'Erro ao ligar o cadastro ao produto da AnyMarket.'); }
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
