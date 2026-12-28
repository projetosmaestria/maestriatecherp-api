const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const vinculos = require('../../services/integracao/magento2/vinculos');

/*
 * Magento 2 — marcação do produto e da grade para a loja, por empresa (Mais ações > Magento 2 em Produtos e Grades).
 *
 *   GET    /integracao/magento2/vinculos/:tipo/:id          marcação por empresa (produto|grade)        1014.01 / 315.01 / 433.68
 *   PUT    /integracao/magento2/vinculos/:tipo/:id          grava as empresas enviadas (tudo ou nada)   1014.03 / 315.03 / 433.68
 *   POST   /integracao/magento2/vinculos/:tipo/:id/enviar   põe o cadastro e as fotos na fila           433.68
 *
 * Ao gravar uma alteração em empresa com a integração ligada, o registro marcado já entra na fila do cadastro (o desktop
 * fazia isso só com a grade). As fotos de quem já está na loja vão pelo "Enviar agora".
 */

const ACESSOS = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento';
const CAMINHO_1014 = `${ACESSOS} &gt; Supervisor &gt; 1014 - Parâmetros das integrações`;
const CAMINHO_433 = `${ACESSOS} &gt; Configurações &gt; 433 - Integrações MaestriaTech &gt; Marcar Sincronizar Dados Magento2 (433.68)`;
const PERMISSOES = {
    consultar: { codigos: ['1014.01', '315.01', '433.68'], caminho: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01) — ou ${CAMINHO_433}` },
    alterar: { codigos: ['1014.03', '315.03', '433.68'], caminho: `${CAMINHO_1014} &gt; Marcar Alterar (1014.03) — ou ${CAMINHO_433}` },
    enviar: { codigos: ['433.68'], caminho: CAMINHO_433 },
};
const SEM_EMPRESA = 'Nenhuma empresa liberada para você tem a integração Magento 2';
const CADASTRO = { produto: ['PRODUTO', 'FOTO_PRODUTO'], grade: ['GRADE', 'FOTO_GRADE'] };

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
    console.error(`Erro em magento2_vinculos.${onde}:`, erro && erro.message);
    res.status(500).json({ message: mensagem });
}

/** { tipo, reg } da rota, ou null com a resposta 404/422 já enviada. */
async function doPedido(req, res) {
    const tipo = String(req.params.tipo || '').toLowerCase();
    const id = String(req.params.id || '');
    if (!Object.prototype.hasOwnProperty.call(vinculos.TIPOS, tipo)) { res.status(404).json({ message: 'Tipo inválido: use produto ou grade.' }); return null; }
    if (!/^\d{1,10}$/.test(id) || Number(id) < 1) { res.status(422).json({ message: 'Código inválido.', erros: ['Código inválido.'] }); return null; }
    const reg = await vinculos.registro(tipo, id);
    if (!reg) { res.status(404).json({ message: `${tipo === 'grade' ? 'A grade' : 'O produto'} ${id} não foi encontrad${tipo === 'grade' ? 'a' : 'o'}.` }); return null; }
    return { tipo, reg };
}

async function empresasLiberadas(req) {
    const saida = [];
    for (const e of await vinculos.empresasDaIntegracao()) if (await filiais.liberada(req, e.empresa)) saida.push(e);
    return saida;
}

async function montarResposta(req, { tipo, reg }, empresas, cadastro) {
    const mapa = await vinculos.vinculos(tipo, reg.codigo, empresas.map((e) => e.empresa));
    const daGrade = tipo === 'produto' ? await vinculos.empresasDaGrade(reg.grade) : new Set();
    return {
        tipo, id: Number(reg.codigo), descricao: reg.descricao || '', ativo: reg.ativo, ...(tipo === 'produto' ? { grade: Number(reg.grade) || null } : {}),
        lojas: cadastro, pode_alterar: await pode(req, 'alterar'), pode_enviar: await pode(req, 'enviar'),
        empresas: empresas.map((e) => {
            const v = mapa.get(e.empresa);
            const lojas = v.marcado || v.lojas.length ? v.lojas : e.lojas_padrao.filter((id) => cadastro.some((l) => l.id === id && l.ativo === 'S'));
            return {
                empresa_id: e.empresa, empresa_nome: e.nome, integracao_ativa: e.ativo ? 'S' : 'N', processado_por: e.processado_por,
                integrar: v.integrar, ativo: v.ativo, visibilidade: v.visibilidade, sku: v.sku, lojas, ...(tipo === 'produto' ? { grade_marcada: daGrade.has(e.empresa) ? 'S' : 'N' } : {}),
            };
        }),
    };
}

module.exports.obter = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar a marcação para o Magento 2', 'consultar');
        const pedido = await doPedido(req, res);
        if (!pedido) return;
        res.json(await montarResposta(req, pedido, await empresasLiberadas(req), await vinculos.lojas()));
    } catch (erro) { erroInterno(res, 'obter', erro, 'Erro ao consultar a marcação para o Magento 2.'); }
};

module.exports.salvar = async function (req, res) {
    try {
        if (!await pode(req, 'alterar')) return semPermissao(res, 'alterar a marcação para o Magento 2', 'alterar');
        const pedido = await doPedido(req, res);
        if (!pedido) return;
        const { tipo, reg } = pedido;
        const liberadas = await empresasLiberadas(req);
        if (!liberadas.length) return res.status(409).json({ message: `${SEM_EMPRESA} (Parâmetros > Integrações > Magento 2).` });
        const permitidas = liberadas.map((e) => e.empresa);
        const cadastro = await vinculos.lojas();
        const aplicar = tipo === 'grade' && String((req.body || {}).aplicar_produtos || '').toUpperCase() === 'S';
        const dbPrincipal = require('../../databases/sq_principal');
        const r = await dbPrincipal.transaction(async (t) => {
            const atuais = await vinculos.vinculos(tipo, reg.codigo, permitidas, t);
            const { empresas, erros } = vinculos.validar(req.body || {}, permitidas, atuais, cadastro);
            if (erros.length) return { corpo: { message: `Corrija antes de gravar:<br>${erros.map(escapar).join('<br>')}`, erros } };
            const usados = await vinculos.skusEmUso(tipo, reg.codigo, empresas, atuais, t);
            if (usados.length) {
                const lista = usados.map((u) => `Empresa ${u.empresa}: o SKU ${u.sku} já é d${u.tipo === 'grade' ? 'a grade' : 'o produto'} ${u.registro}${u.descricao ? ` (${u.descricao})` : ''}`);
                return { corpo: { message: `SKU já usado na mesma empresa (a loja guarda um produto por SKU):<br>${lista.map(escapar).join('<br>')}`, erros: lista, usados } };
            }
            await vinculos.gravar(tipo, reg.codigo, empresas, atuais, t);
            return { empresas, atuais, produtos: aplicar ? await vinculos.marcarProdutosDaGrade(reg.codigo, empresas, t) : 0 };
        });
        if (r.corpo) return res.status(422).json(r.corpo);

        const ids = r.empresas.map((e) => e.empresa);
        const nomes = new Map(liberadas.map((e) => [e.empresa, e.nome]));
        const so = (mapa) => new Map([...mapa].filter(([e]) => ids.includes(e)));
        const antes = vinculos.paraLog(so(r.atuais), nomes, cadastro);
        const depois = vinculos.paraLog(await vinculos.vinculos(tipo, reg.codigo, ids), nomes, cadastro);
        const T = vinculos.TIPOS[tipo];
        await auditoria.registrar(req, {
            tabela: T.tabelaLog, entidade: T.entidade, registroId: Number(reg.codigo), acao: 'A', antes: antes.valores, depois: depois.valores, rotulos: depois.rotulos,
            descricao: `${reg.descricao || reg.codigo}: marcação para o Magento 2${aplicar ? ` (aplicada a ${r.produtos} produto(s) da grade)` : ''}`,
        });

        // Marcado, alterado e com a integração ligada: o cadastro entra na fila (gravação já confirmada)
        const mudou = (e) => ['integrar', 'ativo', 'visibilidade', 'sku', 'lojas'].some((c) => antes.valores[`e${e}_${c}`] !== depois.valores[`e${e}_${c}`]);
        const naFila = r.empresas.filter((e) => e.integrar === 'S' && mudou(e.empresa) && liberadas.some((l) => l.empresa === e.empresa && l.ativo)).map((e) => e.empresa);
        const dados = require('../../services/integracao/magento2/catalogo_dados');
        for (const empresa of naFila) await dados.enfileirar(empresa, CADASTRO[tipo][0], reg.codigo);
        res.json({
            message: `Marcação para o Magento 2 gravada${aplicar ? `; aplicada a ${r.produtos} produto(s) da grade` : ''}${naFila.length ? `. O cadastro está na fila da loja da(s) empresa(s) ${naFila.join(', ')}` : ''}.`,
            na_fila: naFila, ...(await montarResposta(req, pedido, liberadas, cadastro)),
        });
    } catch (erro) { erroInterno(res, 'salvar', erro, 'Erro ao gravar a marcação para o Magento 2.'); }
};

/** A mensagem vai em HTML para a tela: o SKU e a descrição do cadastro não podem levar marcação. */
function escapar(t) { return String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

module.exports.enviar = async function (req, res) {
    try {
        if (!await pode(req, 'enviar')) return semPermissao(res, 'enviar à loja Magento 2', 'enviar');
        const pedido = await doPedido(req, res);
        if (!pedido) return;
        const { tipo, reg } = pedido;
        if (tipo === 'produto') return require('./magento2_fila').enviarProduto(req, res); // leva junto a grade marcada da variação
        const liberadas = (await empresasLiberadas(req)).filter((e) => e.ativo);
        if (!liberadas.length) return res.status(409).json({ message: `${SEM_EMPRESA} ligada (Parâmetros > Integrações > Magento 2).` });
        const mapa = await vinculos.vinculos(tipo, reg.codigo, liberadas.map((e) => e.empresa));
        const enviadas = liberadas.filter((e) => mapa.get(e.empresa).integrar === 'S');
        if (!enviadas.length) return res.status(409).json({ message: `A grade ${reg.codigo} não está marcada para a loja Magento 2 em nenhuma empresa liberada para você. Marque em Mais ações > Magento 2.` });
        const dados = require('../../services/integracao/magento2/catalogo_dados');
        for (const e of enviadas) for (const objeto of CADASTRO[tipo]) await dados.enfileirar(e.empresa, objeto, reg.codigo);
        const codigos = enviadas.map((e) => e.empresa);
        await auditoria.logDesktop(req, '5', `MAGENTO2: GRADE ${reg.codigo} POSTA NA FILA PELO MaestriaTech (EMPRESA(S) ${codigos.join(',')})`).catch(() => {});
        const desktop = enviadas.filter((e) => e.processado_por === 'DESKTOP').map((e) => e.empresa);
        res.json({
            message: `Grade ${reg.codigo} na fila da loja Magento 2 da(s) empresa(s) ${codigos.join(', ')}: vai à loja nos próximos minutos${desktop.length ? ` (empresa(s) ${desktop.join(', ')}: pelo MaestriaTech desktop)` : ''}.`,
            empresas: enviadas.map((e) => ({ empresa: e.empresa, grade: true, por: e.processado_por })),
        });
    } catch (erro) { erroInterno(res, 'enviar', erro, 'Erro ao pôr na fila do Magento 2.'); }
};

module.exports.PERMISSOES = PERMISSOES;
