const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/plug4market/configuracao');
const anuncios = require('../../services/integracao/plug4market/anuncios');
const categorias = require('../../services/integracao/plug4market/categorias');
const caracteristicas = require('../../services/integracao/plug4market/caracteristicas');
const retorno = require('../../services/integracao/plug4market/retorno');
const canaisBusca = require('../../services/integracao/plug4market/canais_busca');
const notificacao = require('../../utils/notificacao');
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
 *   POST /integracao/plug4market/catalogo/:tipo/:id/canais/buscar canais do SKU na loja, sem gravar (etapa 6c)
 *   POST /integracao/plug4market/empresa/:id/canais/buscar        canais de todos os anúncios da empresa, gravando (etapa 6c)
 *   GET  /integracao/plug4market/categorias/:tipo/:id             categoria principal + personalizadas (grupo|subgrupo)
 *   PUT  /integracao/plug4market/categorias/:tipo/:id
 *   GET  /integracao/plug4market/empresa/:id/categorias-loja      árvore da loja (atualizar=1 busca na Xkey Marketplace)
 *   GET  /integracao/plug4market/caracteristica/:id               campo da variação + códigos dos valores por empresa
 *   PUT  /integracao/plug4market/caracteristica/:id
 *   GET  /integracao/plug4market/empresa/:id/atributos?tipo=COR    atributos da loja (para associar pelos valores)
 */

const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech';
const PERMISSOES = {
    consultar: { codigos: ['1014.01', '315.01'], caminho: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)` },
    gravar: { codigos: ['1014.03', '315.03', '433.74'], caminho: `${CAMINHO_1014} &gt; Marcar Alterar (1014.03) — ou ${CAMINHO_433} &gt; Marcar Sincronizar Dados Plug4Market (433.74)` },
    enviar: { codigos: ['433.74'], caminho: `${CAMINHO_433} &gt; Marcar Sincronizar Dados Plug4Market (433.74)` },
};
const SEM_INTEGRACAO = 'Nenhuma empresa liberada para você tem a integração MaestriaTech Marketplace (Parâmetros > Integrações > MaestriaTech Marketplace).';
const NAO_LIBERADA = 'Empresa não encontrada, sem a integração MaestriaTech Marketplace ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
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
    if (!conf || !conf.ativo) { res.status(409).json({ message: `A integração MaestriaTech Marketplace da empresa ${empresaId} está desligada (Parâmetros > Integrações > MaestriaTech Marketplace).` }); return null; }
    return { conf, cliente: criarCliente(conf, { origem: 'catalogo' }) };
}
function erroDaLoja(res, erro, acao) {
    if (!(erro instanceof ErroPlug4Market)) throw erro;
    return res.status(502).json({ message: `Não foi possível ${acao} na MaestriaTech Marketplace: ${erro.message}.` });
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
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar os anúncios da MaestriaTech Marketplace', 'consultar');
        const tipo = tipoDe(req, res, anuncios.TIPOS, 'produto, grade ou padronizado');
        if (!tipo) return;
        const reg = await anuncios.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: naoEncontrado(tipo, req.params.id) });
        res.json({ ...(await respostaAnuncios(tipo, reg, await empresasLiberadas(req))), pode_alterar: await pode(req, 'gravar'), pode_enviar: await pode(req, 'enviar') });
    } catch (erro) { erroInterno(res, 'anuncios', erro, 'Erro ao consultar os anúncios da MaestriaTech Marketplace.'); }
};

module.exports.salvarAnuncios = async function (req, res) {
    if (!await pode(req, 'gravar')) return semPermissao(res, 'alterar os anúncios da MaestriaTech Marketplace', 'gravar');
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
            return res.status(422).json({ message: `SKU já usado por outro registro na mesma empresa (cada SKU aponta para um só item do MaestriaTech):<br>${lista.join('<br>')}`, erros: lista, usados });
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
            descricao: `${reg.descricao || reg.codigo}: anúncios da MaestriaTech Marketplace`,
        });
        res.json({ message: 'Anúncios da MaestriaTech Marketplace gravados.', ...(await respostaAnuncios(tipo, reg, liberadas)), pode_alterar: true, pode_enviar: await pode(req, 'enviar') });
    } catch (erro) { erroInterno(res, 'salvarAnuncios', erro, 'Erro ao gravar os anúncios da MaestriaTech Marketplace.'); }
};

/**
 * "Enviar agora": põe na fila produto, anúncio e fotos (grade: cada produto ativo dela; padronizado: os do padronizado)
 * nas empresas liberadas com a integração ligada e em que o registro tem anúncio ativo. Nas empresas processadas pelo SAX
 * desktop, ele envia nos próximos minutos; nas processadas pelo SAX Web (etapa 6b), a web envia na hora quando são até
 * ENVIO_NA_HORA pendências (as demais ficam para a próxima rodada da fila ou "Sincronizar agora").
 */
const ENVIO_NA_HORA = 30;
module.exports.enviar = async function (req, res) {
    if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar à MaestriaTech Marketplace', 'enviar');
    try {
        const tipo = tipoDe(req, res, anuncios.TIPOS, 'produto, grade ou padronizado');
        if (!tipo) return;
        const reg = await anuncios.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: naoEncontrado(tipo, req.params.id) });
        const liberadas = (await empresasLiberadas(req)).filter((e) => e.ativo);
        if (!liberadas.length) return res.status(409).json({ message: 'Nenhuma empresa liberada para você tem a integração MaestriaTech Marketplace ligada (Parâmetros > Integrações > MaestriaTech Marketplace).' });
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
        await auditoria.logDesktop(req, '5', `MaestriaTech Marketplace: ${tipo.toUpperCase()} ${reg.codigo} POSTO NA FILA PELO MaestriaTech (EMPRESA(S) ${comAnuncio.map((e) => e.empresa).join(',')})`).catch(() => {});
        const partes = [];
        if (desktop.length) partes.push(`Empresa(s) ${desktop.map((e) => e.empresa).join(', ')}: na fila do MaestriaTech desktop, que envia nos próximos minutos.`);
        let envio = null;
        if (web.length) {
            const linhas = await sq.query(`SELECT ID AS id FROM ${B('principal')}.pendencias_integracao WHERE API = 'PLUG4MARKET' AND EMPRESA_ID IN (:empresas)
                AND OBJETO IN (:objetos) AND ID_OBJETO IN (:ids)`, { type: QueryTypes.SELECT, replacements: { empresas: web.map((e) => e.empresa), objetos: OBJETOS_ENVIO[tipo], ids } });
            const nomesWeb = web.map((e) => e.empresa).join(', ');
            if (linhas.length && linhas.length <= ENVIO_NA_HORA) {
                const r = await require('../../services/integracao/plug4market/fila').processar({ ids: linhas.map((l) => Number(l.id)), manual: true, req });
                if (r.ocupado) partes.push(`Empresa(s) ${nomesWeb}: na fila do MaestriaTech, que já está enviando outras pendências; o envio sai em instantes.`);
                else {
                    envio = { enviadas: r.enviadas, erros: r.erros, aguardando: r.aguardando || 0, itens: r.itens.map((i) => ({ objeto: i.objeto, id_objeto: i.id_objeto, empresa: i.empresa, ok: i.ok, aguardar: !!i.aguardar, mensagem: i.mensagem })) };
                    partes.push(`Empresa(s) ${nomesWeb}: ${r.enviadas} envio(s) feito(s) agora pelo MaestriaTech${r.erros ? `, ${r.erros} com erro (veja abaixo e na fila de envio da integração)` : ''}${r.aguardando ? `, ${r.aguardando} aguardando` : ''}.`);
                }
            } else {
                partes.push(`Empresa(s) ${nomesWeb}: ${linhas.length} pendência(s) na fila do MaestriaTech, enviadas na próxima rodada (ou em Parâmetros > Integrações > MaestriaTech Marketplace > Sincronizar agora).`);
            }
        }
        res.json({
            message: `${maiuscula(anuncios.ARTIGO[tipo])} ${reg.codigo} foi posto na fila da MaestriaTech Marketplace. ${partes.join(' ')}`,
            pendencias: total, empresas: comAnuncio.map((e) => e.empresa), empresas_web: web.map((e) => e.empresa), envio,
        });
    } catch (erro) { erroInterno(res, 'enviar', erro, 'Erro ao pôr na fila da MaestriaTech Marketplace.'); }
};

// ------------------------------------------------------------------------------------------------ buscar canais (etapa 6c)

/** Canais com os nomes para a tela (mesmo formato de anuncios.anuncios()). */
async function canaisParaTela(lista, cadastrados) {
    const porId = new Map(cadastrados.map((c) => [c.id, c]));
    const tabelas = await anuncios.tabelasPreco(lista.map((c) => c.tabela_preco_id));
    return lista.map((c) => {
        const cad = porId.get(c.canal_id) || {};
        return {
            id: c.id || null, canal_id: c.canal_id, canal_nome: cad.descricao || `Canal ${c.canal_id} (não encontrado)`, canal_codigo: cad.codigo || null,
            tipo_listagem: cad.tipo_listagem || 'NENHUM', canal_ativo: cad.ativo || 'S', tabela_preco_id: c.tabela_preco_id || 0,
            tabela_preco_nome: tabelas.get(c.tabela_preco_id) || '', anuncio_ml: c.anuncio_ml || '',
        };
    });
}

/**
 * "Buscar canais" de um anúncio (botão "Anúncios/Canais" do desktop): lê o SKU na Xkey Marketplace e devolve os canais do
 * anúncio acrescidos dos que a loja já tem, sem gravar — a tela mostra e o usuário grava (como no desktop).
 * Corpo: { empresa_id, sku, canais: [{ id?, canal_id, tabela_preco_id, anuncio_ml }] } (os canais que estão na tela).
 */
module.exports.buscarCanais = async function (req, res) {
    if (!await pode(req, 'gravar')) return semPermissao(res, 'buscar os canais na MaestriaTech Marketplace', 'gravar');
    try {
        const tipo = tipoDe(req, res, anuncios.TIPOS, 'produto, grade ou padronizado');
        if (!tipo) return;
        const reg = await anuncios.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: naoEncontrado(tipo, req.params.id) });
        const corpo = req.body || {};
        const empresa = Number(corpo.empresa_id);
        const sku = String(corpo.sku ?? '').trim();
        const erros = [];
        if (!(Number.isInteger(empresa) && empresa > 0)) erros.push('Informe a empresa do anúncio.');
        if (!sku) erros.push('Informe o código (SKU) do anúncio: os canais são buscados na MaestriaTech Marketplace pelo SKU.');
        if (corpo.canais !== undefined && !Array.isArray(corpo.canais)) erros.push('Os canais devem vir numa lista.');
        if (erros.length) return res.status(422).json({ message: erros.join('<br>'), erros });
        const c = await clienteDa(req, res, empresa);
        if (!c) return;
        const e = (await empresasLiberadas(req)).find((x) => x.empresa === empresa);
        let produto;
        try { produto = await canaisBusca.produtoDaLoja(c.cliente, sku); } catch (erro) { return erroDaLoja(res, erro, `buscar o SKU ${sku}`); }
        if (!produto) {
            return res.status(404).json({ message: `O SKU ${sku} não foi encontrado na MaestriaTech Marketplace da empresa ${empresa}. Grave o anúncio e use "Enviar agora" antes de buscar os canais.` });
        }
        const cadastrados = await anuncios.canaisCadastrados();
        const atuais = (corpo.canais || []).map((x) => ({ id: Number(x && x.id) || null, canal_id: Number(x && x.canal_id) || 0, tabela_preco_id: Number(x && x.tabela_preco_id) || 0, anuncio_ml: String((x && x.anuncio_ml) || '') }));
        const r = canaisBusca.mesclar({ canaisAtuais: atuais, loja: canaisBusca.daLoja(produto), cadastrados, tabela: e ? e.tabela_padrao : 0, ml: anuncios.TIPOS[tipo].ml });
        const partes = [];
        if (r.incluidos.length) partes.push(`<b>Canais incluídos:</b><br>${r.incluidos.join('<br>')}`);
        if (r.atualizados.length) partes.push(`<b>Anúncios do Mercado Livre preenchidos:</b><br>${r.atualizados.join('<br>')}`);
        if (r.avisos.length) partes.push(`<b>Atenção:</b><br>${r.avisos.join('<br>')}`);
        const message = r.alterado
            ? `${partes.join('<br><br>')}<br><br>Confira e grave para guardar os canais.`
            : `Os anúncios e canais estão atualizados. Nenhuma alteração foi feita.${r.avisos.length ? `<br><br>${partes.join('<br><br>')}` : ''}`;
        res.json({ message, alterado: r.alterado, empresa_id: empresa, sku, canais: await canaisParaTela(r.canais, cadastrados), incluidos: r.incluidos, atualizados: r.atualizados, avisos: r.avisos });
    } catch (erro) { erroInterno(res, 'buscarCanais', erro, 'Erro ao buscar os canais na MaestriaTech Marketplace.'); }
};

/**
 * "Atualizar canais dos produtos" (em massa, por empresa): para cada anúncio de produto e de padronizado com SKU, lê o SKU
 * na Xkey Marketplace e grava os canais que faltam (só acrescenta). Até EM_MASSA_NA_HORA anúncios responde com o resultado;
 * acima disso, roda em segundo plano e avisa no sino. Corpo: { tabela_preco_id (obrigatória: tabela dos canais incluídos),
 * canal_id? (canal de venda do SAX para buscar só ele) }.
 */
const EM_MASSA_NA_HORA = 20;
const emMassaRodando = new Set();
module.exports.buscarCanaisEmMassa = async function (req, res) {
    if (!await pode(req, 'gravar')) return semPermissao(res, 'atualizar os canais dos anúncios na MaestriaTech Marketplace', 'gravar');
    try {
        const empresa = idValido(req, res);
        if (!empresa) return;
        const corpo = req.body || {};
        const tabela = Number(corpo.tabela_preco_id);
        const canalId = corpo.canal_id === undefined || corpo.canal_id === null || corpo.canal_id === '' ? 0 : Number(corpo.canal_id);
        const erros = [];
        const cadastrados = await anuncios.canaisCadastrados();
        if (!(Number.isInteger(tabela) && tabela > 0)) erros.push('Escolha a tabela de preços dos canais que forem incluídos.');
        else if (!(await anuncios.tabelasPreco([tabela])).has(tabela)) erros.push(`A tabela de preços ${tabela} não existe.`);
        const canal = canalId ? cadastrados.find((x) => x.id === canalId) : null;
        if (!(Number.isInteger(canalId) && canalId >= 0) || (canalId && !canal)) erros.push('Canal de venda não encontrado.');
        if (erros.length) return res.status(422).json({ message: erros.join('<br>'), erros });
        const c = await clienteDa(req, res, empresa);
        if (!c) return;
        const chave = `${require('../../utils/banco_empresa').banco('publico')}:${empresa}`;
        if (emMassaRodando.has(chave)) return res.status(409).json({ message: `Os canais da empresa ${empresa} já estão sendo buscados na MaestriaTech Marketplace. Aguarde o aviso no sino.` });
        const lista = await canaisBusca.anunciosComSku(empresa);
        if (!lista.length) return res.json({ message: `A empresa ${empresa} não tem anúncio com código (SKU) para buscar os canais.`, total: 0 });
        const filtro = canal ? canal.codigo : 0;
        const nomeFiltro = canal ? ` (só o canal ${canal.descricao})` : '';
        emMassaRodando.add(chave);
        const rodar = () => executarEmMassa(req, { empresa, cliente: c.cliente, lista, cadastrados, tabela, filtro });
        if (lista.length <= EM_MASSA_NA_HORA) {
            try {
                const r = await rodar();
                return res.json({ message: resumoEmMassa(empresa, r, nomeFiltro), total: lista.length, ...r });
            } catch (erro) {
                if (erro instanceof ErroPlug4Market) return erroDaLoja(res, erro, 'buscar os canais');
                throw erro;
            } finally { emMassaRodando.delete(chave); }
        }
        let aviso;
        try {
            aviso = await notificacao.criar(req.userId, {
                tipo: 'XKEY_MARKETPLACE', situacao: 'P', titulo: `MaestriaTech Marketplace: buscando os canais (empresa ${empresa})`,
                mensagem: `Buscando na MaestriaTech Marketplace os canais de ${lista.length} anúncio(s) da empresa ${empresa}${nomeFiltro}.`,
                link: `param/integracoes/xkey-marketplace/${empresa}`,
            });
        } catch (erro) { emMassaRodando.delete(chave); throw erro; }
        res.status(202).json({
            message: `Buscando os canais de ${lista.length} anúncio(s) da empresa ${empresa}${nomeFiltro} na MaestriaTech Marketplace. Você será avisado no sino quando terminar.`,
            total: lista.length, notificacao_id: aviso, segundo_plano: true,
        });
        rodar()
            .then((r) => notificacao.concluir(aviso, { titulo: `MaestriaTech Marketplace: canais buscados (empresa ${empresa})`, mensagem: resumoEmMassa(empresa, r, nomeFiltro).replace(/<br>/g, '\n').replace(/<[^>]+>/g, '') }))
            .catch((erro) => {
                console.error('Erro em plug4market_catalogo.buscarCanaisEmMassa:', erro && erro.message);
                return notificacao.concluir(aviso, { situacao: 'E', titulo: `MaestriaTech Marketplace: erro ao buscar os canais (empresa ${empresa})`, mensagem: erro instanceof ErroPlug4Market ? `Não foi possível buscar os canais na MaestriaTech Marketplace: ${erro.message}.` : 'Erro ao buscar os canais na MaestriaTech Marketplace.' });
            })
            .catch(() => {})
            .finally(() => emMassaRodando.delete(chave));
    } catch (erro) { erroInterno(res, 'buscarCanaisEmMassa', erro, 'Erro ao buscar os canais na MaestriaTech Marketplace.'); }
};

/** Percorre os anúncios, grava o que faltar e registra a auditoria de cada registro alterado. */
async function executarEmMassa(req, { empresa, cliente, lista, cadastrados, tabela, filtro }) {
    const sq = require('../../databases/sq_principal');
    const r = { consultados: 0, anuncios_alterados: 0, canais_incluidos: 0, anuncios_ml: 0, nao_encontrados: [], erros: [], avisos: [] };
    const antesPorRegistro = new Map();
    const avisos = new Set();
    for (const item of lista) {
        let produto;
        try {
            produto = await canaisBusca.produtoDaLoja(cliente, item.sku);
        } catch (erro) {
            if (!(erro instanceof ErroPlug4Market) || erro.etapa) throw erro; // login ou loja recusados: para tudo
            r.erros.push(`SKU ${item.sku}: ${erro.message}`);
            continue;
        }
        r.consultados += 1;
        if (!produto) { r.nao_encontrados.push(item.sku); continue; }
        const antes = await canaisBusca.canaisDoAnuncio(item.tipo, item.anuncio_id);
        const m = canaisBusca.mesclar({ canaisAtuais: antes, loja: canaisBusca.daLoja(produto), cadastrados, tabela, filtro, ml: anuncios.TIPOS[item.tipo].ml });
        m.avisos.forEach((a) => avisos.add(a));
        if (!m.alterado) continue;
        const chave = `${item.tipo}:${item.registro}`;
        if (!antesPorRegistro.has(chave)) antesPorRegistro.set(chave, { ...item, mapa: await anuncios.anuncios(item.tipo, item.registro, [empresa]) });
        await sq.transaction(async (t) => canaisBusca.aplicar(item.tipo, item.anuncio_id, antes, m.canais, t));
        r.anuncios_alterados += 1;
        r.canais_incluidos += m.canais.filter((x) => !x.id).length;
        r.anuncios_ml += m.atualizados.length + m.canais.filter((x) => !x.id && x.anuncio_ml).length;
    }
    r.avisos = [...avisos];
    const nomes = new Map((await anuncios.empresasDaIntegracao()).map((e) => [e.empresa, e.nome]));
    for (const reg of antesPorRegistro.values()) {
        const T = anuncios.TIPOS[reg.tipo];
        const a = anuncios.paraLog(reg.mapa, nomes);
        const d = anuncios.paraLog(await anuncios.anuncios(reg.tipo, reg.registro, [empresa]), nomes);
        const dados = await anuncios.registro(reg.tipo, reg.registro);
        await auditoria.registrar(req, {
            tabela: T.tabelaLog, entidade: T.entidade, registroId: reg.registro, acao: 'A', antes: a.valores, depois: d.valores, rotulos: { ...a.rotulos, ...d.rotulos },
            descricao: `${(dados && dados.descricao) || reg.registro}: canais buscados na MaestriaTech Marketplace`,
        }).catch((erro) => console.error('Auditoria dos canais da MaestriaTech Marketplace:', erro && erro.message));
    }
    await auditoria.logDesktop(req, '5', `MaestriaTech Marketplace: CANAIS BUSCADOS PELO MaestriaTech (EMPRESA ${empresa}, ${r.anuncios_alterados} ANUNCIO(S) ALTERADO(S))`).catch(() => {});
    return r;
}

function resumoEmMassa(empresa, r, nomeFiltro = '') {
    const linhas = [`Empresa ${empresa}${nomeFiltro}: ${r.consultados} anúncio(s) consultado(s) na MaestriaTech Marketplace.`];
    if (r.anuncios_alterados) linhas.push(`${r.anuncios_alterados} anúncio(s) atualizado(s): ${r.canais_incluidos} canal(is) incluído(s) e ${r.anuncios_ml} anúncio(s) do Mercado Livre ligado(s).`);
    else linhas.push('Os anúncios e canais estão atualizados. Nenhuma alteração foi feita.');
    const lista = (titulo, itens) => { if (itens.length) linhas.push(`<b>${titulo} (${itens.length}):</b> ${itens.slice(0, 20).join(', ')}${itens.length > 20 ? '…' : ''}`); };
    lista('SKU não encontrado na MaestriaTech Marketplace', r.nao_encontrados);
    if (r.erros.length) linhas.push(`<b>Erros (${r.erros.length}):</b><br>${r.erros.slice(0, 10).join('<br>')}${r.erros.length > 10 ? '<br>…' : ''}`);
    if (r.avisos.length) linhas.push(`<b>Atenção:</b><br>${r.avisos.slice(0, 10).join('<br>')}`);
    return linhas.join('<br>');
}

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
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar as categorias da MaestriaTech Marketplace', 'consultar');
        const tipo = tipoDe(req, res, categorias.TIPOS, 'grupo ou subgrupo');
        if (!tipo) return;
        const reg = await categorias.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: `${tipo === 'grupo' ? 'Grupo' : 'Subgrupo'} ${req.params.id} não encontrado.` });
        res.json({ ...(await respostaCategorias(tipo, reg, await empresasLiberadas(req))), pode_alterar: await pode(req, 'gravar') });
    } catch (erro) { erroInterno(res, 'categorias', erro, 'Erro ao consultar as categorias da MaestriaTech Marketplace.'); }
};

module.exports.salvarCategorias = async function (req, res) {
    if (!await pode(req, 'gravar')) return semPermissao(res, 'alterar as categorias da MaestriaTech Marketplace', 'gravar');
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
            descricao: `${reg.descricao || reg.id}: categorias da MaestriaTech Marketplace`,
        });
        res.json({ message: 'Categorias da MaestriaTech Marketplace gravadas.', ...(await respostaCategorias(tipo, novo, liberadas)), pode_alterar: true });
    } catch (erro) { erroInterno(res, 'salvarCategorias', erro, 'Erro ao gravar as categorias da MaestriaTech Marketplace.'); }
};

/** Árvore de categorias personalizadas da loja (cache); atualizar=1 busca de novo na Xkey Marketplace (exige gravar). */
module.exports.categoriasLoja = async function (req, res) {
    try {
        const atualizar = String(req.query.atualizar || '') === '1';
        if (!await pode(req, atualizar ? 'gravar' : 'consultar')) return semPermissao(res, atualizar ? 'atualizar as categorias da MaestriaTech Marketplace' : 'consultar as categorias da MaestriaTech Marketplace', atualizar ? 'gravar' : 'consultar');
        const empresa = idValido(req, res);
        if (!empresa) return;
        if (atualizar) {
            const c = await clienteDa(req, res, empresa);
            if (!c) return;
            try {
                const nos = await categorias.atualizarArvore(empresa, c.cliente);
                await auditoria.logDesktop(req, '5', `MaestriaTech Marketplace: CATEGORIAS DA LOJA ATUALIZADAS PELO MaestriaTech (EMPRESA ${empresa}, ${nos.length} ITENS)`).catch(() => {});
                return res.json({ message: `${nos.length} categoria(s) lida(s) da MaestriaTech Marketplace.`, empresa_id: empresa, atualizada: true, categorias: nos });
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
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar a característica na MaestriaTech Marketplace', 'consultar');
        if (!idValido(req, res)) return;
        const reg = await caracteristicas.registro(req.params.id);
        if (!reg) return res.status(404).json({ message: `Característica ${req.params.id} não encontrada.` });
        res.json({ ...(await respostaCaracteristica(reg, await empresasLiberadas(req))), pode_alterar: await pode(req, 'gravar') });
    } catch (erro) { erroInterno(res, 'caracteristica', erro, 'Erro ao consultar a característica na MaestriaTech Marketplace.'); }
};

module.exports.salvarCaracteristica = async function (req, res) {
    if (!await pode(req, 'gravar')) return semPermissao(res, 'alterar a característica na MaestriaTech Marketplace', 'gravar');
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
            descricao: `${reg.descricao || reg.codigo}: MaestriaTech Marketplace`,
        });
        res.json({ message: 'Característica na MaestriaTech Marketplace gravada.', ...(await respostaCaracteristica(novo, liberadas)), pode_alterar: true });
    } catch (erro) { erroInterno(res, 'salvarCaracteristica', erro, 'Erro ao gravar a característica na MaestriaTech Marketplace.'); }
};

/** Atributos da loja de um tipo (GET /attributes?type=N), para associar aos valores pela tela. Exige gravar. */
module.exports.atributos = async function (req, res) {
    try {
        if (!await pode(req, 'gravar')) return semPermissao(res, 'buscar os atributos na MaestriaTech Marketplace', 'gravar');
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
    } catch (erro) { erroInterno(res, 'atributos', erro, 'Erro ao buscar os atributos na MaestriaTech Marketplace.'); }
};

module.exports.PERMISSOES = PERMISSOES;
