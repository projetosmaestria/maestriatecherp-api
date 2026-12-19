const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/plug4market/configuracao');
const anuncios = require('../../services/integracao/plug4market/anuncios');
const categorias = require('../../services/integracao/plug4market/categorias');
const caracteristicas = require('../../services/integracao/plug4market/caracteristicas');
const retorno = require('../../services/integracao/plug4market/retorno');
const { criarCliente, ErroPlug4Market } = require('../../services/integracao/plug4market/cliente_http');

/*
 * Xkey Marketplace (Plug4Market), etapa 6a: o "Mais ações > Xkey Marketplace" dos cadastros (decisões de 19/12/2026,
 * docs/xkey_marketplace/README.md). As telas do desktop não conferiam permissão; aqui:
 *   consultar  1014.01 ou 315.01
 *   gravar     1014.03, 315.03 ou 433.74
 *   enviar     433.74 (põe o catálogo na fila do SAX desktop; empresas processadas pela web enviam na etapa 6b)
 *
 *   GET  /integracao/plug4market/catalogo/:tipo/:id               anúncios por empresa (produto|grade|padronizado)
 *   PUT  /integracao/plug4market/catalogo/:tipo/:id               grava as empresas enviadas (+ fotos)
 *   POST /integracao/plug4market/catalogo/:tipo/:id/enviar        põe produto, anúncio e fotos na fila
 *   GET  /integracao/plug4market/categorias/:tipo/:id             categoria principal + personalizadas (grupo|subgrupo)
 *   PUT  /integracao/plug4market/categorias/:tipo/:id
 *   GET  /integracao/plug4market/empresa/:id/categorias-loja      árvore da loja (atualizar=1 busca na Xkey Marketplace)
 *   GET  /integracao/plug4market/caracteristica/:id               campo da variação + códigos dos valores por empresa
 *   PUT  /integracao/plug4market/caracteristica/:id
 *   GET  /integracao/plug4market/empresa/:id/atributos?tipo=COR    atributos da loja (para associar pelos valores)
 */

const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações SAX';
const PERMISSOES = {
    consultar: { codigos: ['1014.01', '315.01'], caminho: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)` },
    gravar: { codigos: ['1014.03', '315.03', '433.74'], caminho: `${CAMINHO_1014} &gt; Marcar Alterar (1014.03) — ou ${CAMINHO_433} &gt; Marcar Sincronizar Dados Plug4Market (433.74)` },
    enviar: { codigos: ['433.74'], caminho: `${CAMINHO_433} &gt; Marcar Sincronizar Dados Plug4Market (433.74)` },
};
const SEM_INTEGRACAO = 'Nenhuma empresa liberada para você tem a integração Xkey Marketplace (Parâmetros > Integrações > Xkey Marketplace).';
const NAO_LIBERADA = 'Empresa não encontrada, sem a integração Xkey Marketplace ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const OBJETOS_ENVIO = {
    produto: ['PRODUTO', 'ANUNCIO_PRODUTO', 'FOTO_PRODUTO'],
    grade: ['PRODUTO', 'ANUNCIO_PRODUTO'],
    padronizado: ['PADRONIZADO', 'ANUNCIO_PADRONIZADO', 'FOTO_PADRONIZADO'],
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
function erroInterno(res, onde, erro, mensagem) {
    console.error(`Erro em plug4market_catalogo.${onde}:`, erro && erro.message);
    res.status(500).json({ message: mensagem });
}
const maiuscula = (t) => `${String(t).charAt(0).toUpperCase()}${String(t).slice(1)}`;
const naoEncontrado = (tipo, id) => `${maiuscula(anuncios.ARTIGO[tipo] || `o ${tipo}`)} ${id} não foi encontrad${tipo === 'grade' ? 'a' : 'o'}.`;

/** Empresas com a integração e liberadas ao usuário. */
async function empresasLiberadas(req) {
    const lista = await anuncios.empresasDaIntegracao();
    const saida = [];
    for (const e of lista) if (await filiais.liberada(req, e.empresa)) saida.push(e);
    return saida;
}
function idValido(req, res) {
    if (!/^\d+$/.test(String(req.params.id || '')) || !(Number(req.params.id) > 0)) {
        res.status(422).json({ message: 'Código inválido.', erros: ['Código inválido.'] });
        return null;
    }
    return Number(req.params.id);
}
function tipoDe(req, res, tipos, texto) {
    const tipo = String(req.params.tipo || '').toLowerCase();
    if (!tipos[tipo]) { res.status(404).json({ message: `Tipo inválido: use ${texto}.` }); return null; }
    return idValido(req, res) ? tipo : null;
}
const empresaSaida = (e) => ({ empresa_id: e.empresa, empresa_nome: e.nome, integracao_ativa: e.ativo ? 'S' : 'N', processado_por: e.processado_por });

/** Cliente HTTP da empresa liberada (login sem gravar token quando o desktop processa). */
async function clienteDa(req, res, empresaId) {
    const liberadas = await empresasLiberadas(req);
    const e = liberadas.find((x) => x.empresa === empresaId);
    if (!e) { res.status(404).json({ message: NAO_LIBERADA }); return null; }
    const conf = await configuracao.configuracao(empresaId);
    if (!conf || !conf.ativo) { res.status(409).json({ message: `A integração Xkey Marketplace da empresa ${empresaId} está desligada (Parâmetros > Integrações > Xkey Marketplace).` }); return null; }
    return { conf, cliente: criarCliente(conf, { origem: 'catalogo' }) };
}
function erroDaLoja(res, erro, acao) {
    if (!(erro instanceof ErroPlug4Market)) throw erro;
    return res.status(502).json({ message: `Não foi possível ${acao} na Xkey Marketplace: ${erro.message}.` });
}

// ------------------------------------------------------------------------------------------------ anúncios

async function respostaAnuncios(tipo, reg, liberadas) {
    const ids = liberadas.map((e) => e.empresa);
    const mapa = await anuncios.anuncios(tipo, reg.codigo, ids);
    const padrao = await anuncios.canaisPadrao(liberadas);
    const canais = await anuncios.canaisCadastrados();
    const tabelas = await anuncios.tabelasPreco([...liberadas.map((e) => e.tabela_padrao), ...canais.map((c) => c.tabela_preco_id)]);
    const skus = new Map();
    for (const e of liberadas) {
        const conf = await configuracao.configuracao(e.empresa).catch(() => null);
        skus.set(e.empresa, await anuncios.skuSugerido(tipo, reg, conf && conf.skuProduto));
    }
    return {
        tipo, id: Number(reg.codigo), descricao: reg.descricao || '', descricao_ecommerce: reg.descricao_ecommerce || '', ativo: reg.ativo,
        ...(tipo === 'produto' ? { grade: Number(reg.grade) || null } : {}),
        tipos_saldo: anuncios.TIPOS_SALDO.map((v) => ({ valor: v, nome: anuncios.NOMES_SALDO[v] })),
        canais: canais.map((c) => ({ ...c, tabela_preco_nome: tabelas.get(c.tabela_preco_id) || '' })),
        fotos: await anuncios.fotos(tipo, reg.codigo),
        empresas: liberadas.map((e) => ({
            ...empresaSaida(e), tabela_padrao_id: e.tabela_padrao, tabela_padrao_nome: tabelas.get(e.tabela_padrao) || '',
            canais_padrao: padrao.get(e.empresa) || [], sku_sugerido: skus.get(e.empresa) || '', ...mapa.get(e.empresa),
        })),
    };
}

module.exports.anuncios = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar os anúncios da Xkey Marketplace', 'consultar');
        const tipo = tipoDe(req, res, anuncios.TIPOS, 'produto, grade ou padronizado');
        if (!tipo) return;
        const reg = await anuncios.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: naoEncontrado(tipo, req.params.id) });
        res.json({ ...(await respostaAnuncios(tipo, reg, await empresasLiberadas(req))), pode_alterar: await pode(req, 'gravar'), pode_enviar: await pode(req, 'enviar') });
    } catch (erro) { erroInterno(res, 'anuncios', erro, 'Erro ao consultar os anúncios da Xkey Marketplace.'); }
};

module.exports.salvarAnuncios = async function (req, res) {
    if (!await pode(req, 'gravar')) return semPermissao(res, 'alterar os anúncios da Xkey Marketplace', 'gravar');
    try {
        const tipo = tipoDe(req, res, anuncios.TIPOS, 'produto, grade ou padronizado');
        if (!tipo) return;
        const reg = await anuncios.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: naoEncontrado(tipo, req.params.id) });
        const liberadas = await empresasLiberadas(req);
        if (!liberadas.length) return res.status(409).json({ message: SEM_INTEGRACAO });
        const { empresas, fotos, erros } = anuncios.validar(tipo, req.body || {}, liberadas.map((e) => e.empresa));
        if (!erros.length) erros.push(...await anuncios.conferirCodigos(tipo, reg.codigo, empresas, fotos));
        if (erros.length) return res.status(422).json({ message: `Corrija antes de gravar:<br>${erros.join('<br>')}`, erros });
        const usados = await anuncios.skusEmUso(tipo, reg.codigo, empresas);
        if (usados.length) {
            const lista = usados.map((u) => `Empresa ${u.empresa}: o SKU ${u.sku} já é d${u.tipo === 'grade' ? 'a grade' : `o ${u.tipo}`} ${u.registro}${u.descricao ? ` (${u.descricao})` : ''}`);
            return res.status(422).json({ message: `SKU já usado por outro registro na mesma empresa (cada SKU aponta para um só item do SAX):<br>${lista.join('<br>')}`, erros: lista, usados });
        }
        const nomes = new Map(liberadas.map((e) => [e.empresa, e.nome]));
        const ids = empresas.map((e) => e.empresa);
        const antes = await anuncios.anuncios(tipo, reg.codigo, ids);
        const fotosAntes = fotos.length ? await anuncios.fotos(tipo, reg.codigo) : null;
        const db = require('../../databases/sq_principal');
        await db.transaction(async (t) => anuncios.gravar(tipo, reg.codigo, empresas, fotos, t));
        const depois = await anuncios.anuncios(tipo, reg.codigo, ids);
        const fotosDepois = fotos.length ? await anuncios.fotos(tipo, reg.codigo) : null;
        const a = anuncios.paraLog(antes, nomes, fotosAntes);
        const d = anuncios.paraLog(depois, nomes, fotosDepois);
        const T = anuncios.TIPOS[tipo];
        await auditoria.registrar(req, {
            tabela: T.tabelaLog, entidade: T.entidade, registroId: Number(reg.codigo), acao: 'A', antes: a.valores, depois: d.valores, rotulos: { ...a.rotulos, ...d.rotulos },
            descricao: `${reg.descricao || reg.codigo}: anúncios da Xkey Marketplace`,
        });
        res.json({ message: 'Anúncios da Xkey Marketplace gravados.', ...(await respostaAnuncios(tipo, reg, liberadas)), pode_alterar: true, pode_enviar: await pode(req, 'enviar') });
    } catch (erro) { erroInterno(res, 'salvarAnuncios', erro, 'Erro ao gravar os anúncios da Xkey Marketplace.'); }
};

/**
 * "Enviar agora": põe na fila produto, anúncio e fotos (grade: cada produto ativo dela; padronizado: os do padronizado)
 * nas empresas liberadas com a integração ligada e em que o registro tem anúncio ativo. Nas empresas processadas pelo SAX
 * desktop, ele envia nos próximos minutos; nas processadas pelo SAX Web (etapa 6b), a web envia na hora quando são até
 * ENVIO_NA_HORA pendências (as demais ficam para a próxima rodada da fila ou "Sincronizar agora").
 */
const ENVIO_NA_HORA = 30;
module.exports.enviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar à Xkey Marketplace', 'enviar');
    try {
        const tipo = tipoDe(req, res, anuncios.TIPOS, 'produto, grade ou padronizado');
        if (!tipo) return;
        const reg = await anuncios.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: naoEncontrado(tipo, req.params.id) });
        const liberadas = (await empresasLiberadas(req)).filter((e) => e.ativo);
        if (!liberadas.length) return res.status(409).json({ message: 'Nenhuma empresa liberada para você tem a integração Xkey Marketplace ligada (Parâmetros > Integrações > Xkey Marketplace).' });
        const mapa = await anuncios.anuncios(tipo, reg.codigo, liberadas.map((e) => e.empresa));
        const comAnuncio = liberadas.filter((e) => (mapa.get(e.empresa) || { anuncios: [] }).anuncios.some((a) => a.ativo === 'S'));
        if (!comAnuncio.length) {
            return res.status(409).json({ message: `${maiuscula(anuncios.ARTIGO[tipo])} ${reg.codigo} não tem anúncio ativo em nenhuma empresa liberada para você com a integração ligada. Inclua o anúncio e grave antes de enviar.` });
        }
        const web = comAnuncio.filter((e) => e.processado_por === 'WEB');
        const desktop = comAnuncio.filter((e) => e.processado_por !== 'WEB');
        const { QueryTypes } = require('sequelize');
        const sq = require('../../databases/sq_principal');
        const B = (n) => require('../../utils/banco_empresa').banco(n);
        const ids = tipo === 'grade'
            ? (await sq.query(`SELECT CODIGO AS c FROM ${B('publico')}.cad_prod WHERE GRADE = :g AND IFNULL(ATIVO, 'S') <> 'N'`,
                { type: QueryTypes.SELECT, replacements: { g: Number(reg.codigo) } })).map((l) => Number(l.c))
            : [Number(reg.codigo)];
        if (!ids.length) return res.status(409).json({ message: `A grade ${reg.codigo} não tem produtos ativos para enviar.` });
        let total = 0;
        for (const e of comAnuncio) {
            for (const idObjeto of ids) {
                for (const objeto of OBJETOS_ENVIO[tipo]) { await retorno.enfileirar({ objeto, idObjeto, empresa: e.empresa }); total += 1; }
            }
        }
        await auditoria.logDesktop(req, '5', `XKEY MARKETPLACE: ${tipo.toUpperCase()} ${reg.codigo} POSTO NA FILA PELO SAX WEB (EMPRESA(S) ${comAnuncio.map((e) => e.empresa).join(',')})`).catch(() => {});
        const partes = [];
        if (desktop.length) partes.push(`Empresa(s) ${desktop.map((e) => e.empresa).join(', ')}: na fila do SAX desktop, que envia nos próximos minutos.`);
        let envio = null;
        if (web.length) {
            const linhas = await sq.query(`SELECT ID AS id FROM ${B('principal')}.pendencias_integracao WHERE API = 'PLUG4MARKET' AND EMPRESA_ID IN (:empresas)
                AND OBJETO IN (:objetos) AND ID_OBJETO IN (:ids)`, { type: QueryTypes.SELECT, replacements: { empresas: web.map((e) => e.empresa), objetos: OBJETOS_ENVIO[tipo], ids } });
            const nomesWeb = web.map((e) => e.empresa).join(', ');
            if (linhas.length && linhas.length <= ENVIO_NA_HORA) {
                const r = await require('../../services/integracao/plug4market/fila').processar({ ids: linhas.map((l) => Number(l.id)), manual: true, req });
                if (r.ocupado) partes.push(`Empresa(s) ${nomesWeb}: na fila do SAX Web, que já está enviando outras pendências; o envio sai em instantes.`);
                else {
                    envio = { enviadas: r.enviadas, erros: r.erros, aguardando: r.aguardando || 0, itens: r.itens.map((i) => ({ objeto: i.objeto, id_objeto: i.id_objeto, empresa: i.empresa, ok: i.ok, aguardar: !!i.aguardar, mensagem: i.mensagem })) };
                    partes.push(`Empresa(s) ${nomesWeb}: ${r.enviadas} envio(s) feito(s) agora pelo SAX Web${r.erros ? `, ${r.erros} com erro (veja abaixo e na fila de envio da integração)` : ''}${r.aguardando ? `, ${r.aguardando} aguardando` : ''}.`);
                }
            } else {
                partes.push(`Empresa(s) ${nomesWeb}: ${linhas.length} pendência(s) na fila do SAX Web, enviadas na próxima rodada (ou em Parâmetros > Integrações > Xkey Marketplace > Sincronizar agora).`);
            }
        }
        res.json({
            message: `${maiuscula(anuncios.ARTIGO[tipo])} ${reg.codigo} foi posto na fila da Xkey Marketplace. ${partes.join(' ')}`,
            pendencias: total, empresas: comAnuncio.map((e) => e.empresa), empresas_web: web.map((e) => e.empresa), envio,
        });
    } catch (erro) { erroInterno(res, 'enviar', erro, 'Erro ao pôr na fila da Xkey Marketplace.'); }
};

// ------------------------------------------------------------------------------------------------ categorias

async function respostaCategorias(tipo, reg, liberadas) {
    const mapa = await categorias.categorias(tipo, reg.id, liberadas.map((e) => e.empresa));
    return {
        tipo, id: reg.id, descricao: reg.descricao || '', ativo: reg.ativo, principal: reg.principal || '',
        empresas: liberadas.map((e) => ({ ...empresaSaida(e), categorias: mapa.get(e.empresa) || [] })),
    };
}

module.exports.categorias = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar as categorias da Xkey Marketplace', 'consultar');
        const tipo = tipoDe(req, res, categorias.TIPOS, 'grupo ou subgrupo');
        if (!tipo) return;
        const reg = await categorias.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: `${tipo === 'grupo' ? 'Grupo' : 'Subgrupo'} ${req.params.id} não encontrado.` });
        res.json({ ...(await respostaCategorias(tipo, reg, await empresasLiberadas(req))), pode_alterar: await pode(req, 'gravar') });
    } catch (erro) { erroInterno(res, 'categorias', erro, 'Erro ao consultar as categorias da Xkey Marketplace.'); }
};

module.exports.salvarCategorias = async function (req, res) {
    if (!await pode(req, 'gravar')) return semPermissao(res, 'alterar as categorias da Xkey Marketplace', 'gravar');
    try {
        const tipo = tipoDe(req, res, categorias.TIPOS, 'grupo ou subgrupo');
        if (!tipo) return;
        const reg = await categorias.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: `${tipo === 'grupo' ? 'Grupo' : 'Subgrupo'} ${req.params.id} não encontrado.` });
        const liberadas = await empresasLiberadas(req);
        if (!liberadas.length) return res.status(409).json({ message: SEM_INTEGRACAO });
        const { principal, empresas, erros } = categorias.validar(req.body || {}, liberadas.map((e) => e.empresa));
        const conferidas = erros.length ? { erros: [], escolhidas: new Map() } : await categorias.conferir(empresas);
        erros.push(...conferidas.erros);
        if (erros.length) return res.status(422).json({ message: `Corrija antes de gravar:<br>${erros.join('<br>')}`, erros });
        const nomes = new Map(liberadas.map((e) => [e.empresa, e.nome]));
        const ids = empresas.map((e) => e.empresa);
        const antes = categorias.paraLog(reg.principal, await categorias.categorias(tipo, reg.id, ids), nomes);
        const db = require('../../databases/sq_principal');
        await db.transaction(async (t) => categorias.gravar(tipo, reg.id, principal, conferidas.escolhidas, t));
        const novo = await categorias.registro(tipo, reg.id);
        const depois = categorias.paraLog(novo.principal, await categorias.categorias(tipo, reg.id, ids), nomes);
        const T = categorias.TIPOS[tipo];
        await auditoria.registrar(req, {
            tabela: T.tabelaLog, entidade: T.entidade, registroId: reg.id, acao: 'A', antes: antes.valores, depois: depois.valores, rotulos: { ...antes.rotulos, ...depois.rotulos },
            descricao: `${reg.descricao || reg.id}: categorias da Xkey Marketplace`,
        });
        res.json({ message: 'Categorias da Xkey Marketplace gravadas.', ...(await respostaCategorias(tipo, novo, liberadas)), pode_alterar: true });
    } catch (erro) { erroInterno(res, 'salvarCategorias', erro, 'Erro ao gravar as categorias da Xkey Marketplace.'); }
};

/** Árvore de categorias personalizadas da loja (cache); atualizar=1 busca de novo na Xkey Marketplace (exige gravar). */
module.exports.categoriasLoja = async function (req, res) {
    try {
        const atualizar = String(req.query.atualizar || '') === '1';
        if (!await pode(req, atualizar ? 'gravar' : 'consultar')) return semPermissao(res, atualizar ? 'atualizar as categorias da Xkey Marketplace' : 'consultar as categorias da Xkey Marketplace', atualizar ? 'gravar' : 'consultar');
        const empresa = idValido(req, res);
        if (!empresa) return;
        if (atualizar) {
            const c = await clienteDa(req, res, empresa);
            if (!c) return;
            try {
                const nos = await categorias.atualizarArvore(empresa, c.cliente);
                await auditoria.logDesktop(req, '5', `XKEY MARKETPLACE: CATEGORIAS DA LOJA ATUALIZADAS PELO SAX WEB (EMPRESA ${empresa}, ${nos.length} ITENS)`).catch(() => {});
                return res.json({ message: `${nos.length} categoria(s) lida(s) da Xkey Marketplace.`, empresa_id: empresa, atualizada: true, categorias: nos });
            } catch (erro) { return erroDaLoja(res, erro, 'ler as categorias'); }
        }
        if (!(await empresasLiberadas(req)).some((e) => e.empresa === empresa)) return res.status(404).json({ message: NAO_LIBERADA });
        res.json({ empresa_id: empresa, atualizada: false, categorias: await categorias.arvore(empresa) });
    } catch (erro) { erroInterno(res, 'categoriasLoja', erro, 'Erro ao consultar as categorias da loja.'); }
};

// ------------------------------------------------------------------------------------------------ características

async function respostaCaracteristica(reg, liberadas) {
    const itens = await caracteristicas.itens(reg.codigo);
    const mapa = await caracteristicas.codigos(reg.codigo, liberadas.map((e) => e.empresa));
    return {
        id: reg.codigo, descricao: reg.descricao || '', campo: reg.campo || '',
        campos: caracteristicas.CAMPOS.map((v) => ({ valor: v, nome: caracteristicas.NOMES_CAMPO[v] })),
        tipos_atributo: Object.keys(caracteristicas.TIPOS_ATRIBUTO).map((v) => ({ valor: v, nome: caracteristicas.NOMES_ATRIBUTO[v] })),
        itens,
        empresas: liberadas.map((e) => ({ ...empresaSaida(e), codigos: [...(mapa.get(e.empresa) || new Map())].map(([item, codigo]) => ({ item, codigo })) })),
    };
}

module.exports.caracteristica = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar a característica na Xkey Marketplace', 'consultar');
        if (!idValido(req, res)) return;
        const reg = await caracteristicas.registro(req.params.id);
        if (!reg) return res.status(404).json({ message: `Característica ${req.params.id} não encontrada.` });
        res.json({ ...(await respostaCaracteristica(reg, await empresasLiberadas(req))), pode_alterar: await pode(req, 'gravar') });
    } catch (erro) { erroInterno(res, 'caracteristica', erro, 'Erro ao consultar a característica na Xkey Marketplace.'); }
};

module.exports.salvarCaracteristica = async function (req, res) {
    if (!await pode(req, 'gravar')) return semPermissao(res, 'alterar a característica na Xkey Marketplace', 'gravar');
    try {
        if (!idValido(req, res)) return;
        const reg = await caracteristicas.registro(req.params.id);
        if (!reg) return res.status(404).json({ message: `Característica ${req.params.id} não encontrada.` });
        const liberadas = await empresasLiberadas(req);
        if (!liberadas.length) return res.status(409).json({ message: SEM_INTEGRACAO });
        const itens = await caracteristicas.itens(reg.codigo);
        const { campo, empresas, erros } = caracteristicas.validar(req.body || {}, liberadas.map((e) => e.empresa), itens.map((i) => i.item));
        if (erros.length) return res.status(422).json({ message: `Corrija antes de gravar:<br>${erros.join('<br>')}`, erros });
        const nomes = new Map(liberadas.map((e) => [e.empresa, e.nome]));
        const ids = empresas.map((e) => e.empresa);
        const antes = caracteristicas.paraLog(reg.campo, await caracteristicas.codigos(reg.codigo, ids), nomes, itens);
        const db = require('../../databases/sq_principal');
        await db.transaction(async (t) => caracteristicas.gravar(reg.codigo, campo, empresas, t));
        const novo = await caracteristicas.registro(reg.codigo);
        const depois = caracteristicas.paraLog(novo.campo, await caracteristicas.codigos(reg.codigo, ids), nomes, itens);
        await auditoria.registrar(req, {
            tabela: 'carac_grade', entidade: 'Característica de grade', registroId: reg.codigo, acao: 'A', antes: antes.valores, depois: depois.valores, rotulos: { ...antes.rotulos, ...depois.rotulos },
            descricao: `${reg.descricao || reg.codigo}: Xkey Marketplace`,
        });
        res.json({ message: 'Característica na Xkey Marketplace gravada.', ...(await respostaCaracteristica(novo, liberadas)), pode_alterar: true });
    } catch (erro) { erroInterno(res, 'salvarCaracteristica', erro, 'Erro ao gravar a característica na Xkey Marketplace.'); }
};

/** Atributos da loja de um tipo (GET /attributes?type=N), para associar aos valores pela tela. Exige gravar. */
module.exports.atributos = async function (req, res) {
    try {
        if (!await pode(req, 'gravar')) return semPermissao(res, 'buscar os atributos na Xkey Marketplace', 'gravar');
        const empresa = idValido(req, res);
        if (!empresa) return;
        const tipo = String(req.query.tipo || '').toUpperCase();
        if (!(tipo in caracteristicas.TIPOS_ATRIBUTO)) return res.status(422).json({ message: 'Tipo de atributo inválido: use COR, TAMANHO, SABOR, VOLTAGEM, POTENCIA ou MODELO.', erros: ['Tipo inválido.'] });
        const c = await clienteDa(req, res, empresa);
        if (!c) return;
        try {
            const lista = await caracteristicas.atributos(c.cliente, tipo);
            res.json({ empresa_id: empresa, tipo, atributos: lista });
        } catch (erro) { return erroDaLoja(res, erro, 'ler os atributos'); }
    } catch (erro) { erroInterno(res, 'atributos', erro, 'Erro ao buscar os atributos na Xkey Marketplace.'); }
};

module.exports.PERMISSOES = PERMISSOES;
