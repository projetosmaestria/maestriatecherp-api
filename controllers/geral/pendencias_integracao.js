const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const fila = require('../../services/financeiro/projuris/fila');
const filtrosTela = require('./pendencias_integracao_filtros');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');

/*
 * Pendências de integração (${DB_PREFIX}_principal.pendencias_integracao, a fila de integrações do SAX desktop), no
 * painel de Integrações SAX do desktop (u_IntegracaoSAXWeb.pas). Lista as de qualquer integração; reprocessar e excluir
 * pela web, por enquanto, só as do ProJuris (as demais continuam no desktop).
 *
 *   GET    /pendencias_integracao              listagem (filtros: api, empresa, situacao = erro | aguardando, busca, avancado;
 *                                               somente_total=1; colunas e ordem pelo catálogo de pendencias_integracao_filtros.js)
 *   GET    /pendencias_integracao/filtros      catálogo do filtro avançado (campos, opções das listas e filtros prontos)
 *   GET    /pendencias_integracao/apis         integrações que têm pendências (filtro da tela)
 *   POST   /pendencias_integracao/reprocessar  { ids }  envia de novo (ProJuris: 433.108 - Dados ProJuris)
 *   DELETE /pendencias_integracao              { ids }  exclui (ProJuris: 433.112 - Excluir Pendências ProJuris), tudo ou nada
 *
 * Consultar: 433.108, 433.112 ou 1014.01 (Parâmetros das integrações). Só empresas liberadas ao usuário.
 */

const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v ?? '').trim();
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações SAX';
const PERMISSOES = {
    consultar: { codigos: ['433.108', '433.112', '1014.01'], funcao: 'Dados ProJuris (433.108)', caminho: CAMINHO_433 },
    reprocessar: { codigos: ['433.108'], funcao: 'Dados ProJuris (433.108)', caminho: CAMINHO_433 },
    excluir: { codigos: ['433.112'], funcao: 'Excluir Pendências ProJuris (433.112)', caminho: CAMINHO_433 },
};
const NOMES_API = { XKEYCHAT: 'XKEYchat', PROJURIS: 'ProJuris', XKEY: 'SAX Web (antigo)', MERCOS: 'Mercos', CONCILIADORA: 'Conciliadora', ONVIO: 'Onvio' };
const NOMES_OBJETO_FIXOS = { CONTA_RECEBER: 'Título a receber', CONTA_PAGAR: 'Título a pagar', CLIENTE: 'Cliente', PRODUTO: 'Produto', NOTA_FISCAL: 'Nota fiscal', PEDIDO_VENDA: 'Pedido de venda',
	CARACTERISTICA_GRADE: 'Característica de grade', ESTOQUE_PRODUTO: 'Estoque do produto', GRADE: 'Grade', PRECO_PRODUTO: 'Preço do produto', PEDIDO: 'Pedido',
	ORCAMENTO: 'Orçamento', MENSAGEM: 'Mensagem', COBRANCA: 'Cobrança', FATURAMENTO: 'Faturamento', LINK_PAGAMENTO: 'Link de pagamento', FORNECEDOR: 'Fornecedor' };
// Tipo de registro sem nome cadastrado: o código em texto ("ESTOQUE_PRODUTO" → "Estoque produto")
const NOMES_OBJETO = new Proxy(NOMES_OBJETO_FIXOS, { get: (t, k) => (typeof k !== 'string' || !k ? t[k] : t[k] || (k.charAt(0) + k.slice(1).toLowerCase()).replace(/_/g, ' ')) });
const nomeApi = (a) => NOMES_API[a] || String(a || '').replace(/_/g, ' ').toLowerCase().replace(/(^|\s)\S/g, (x) => x.toUpperCase());

async function pode(req, tipo) {
    for (const codigo of PERMISSOES[tipo].codigos) if (await helper.verificarPermissao(codigo, req.userId)) return true;
    return false;
}
function semPermissao(res, acao, tipo) {
    const p = PERMISSOES[tipo];
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho} &gt; Marcar ${p.funcao}</small>`,
        permissao: p.codigos[0],
    });
}

const ORDEM = {
    id: 'p.ID', api: 'p.API', objeto: 'p.OBJETO', id_objeto: 'p.ID_OBJETO', empresa: 'p.EMPRESA_ID', data_cadastro: 'p.DATA_CADASTRO', data_integracao: 'p.DATA_INTEGRACAO',
    situacao: filtrosTela.SQL.SITUACAO, origem: filtrosTela.SQL.ORIGEM, documento: 'TRIM(cr.DOCUMENTO)', cliente: filtrosTela.SQL.CLIENTE, valor: 'cr.VALOR', vencimento: 'cr.VENCIMENTO',
};

class ErroAvancado extends Error {}

async function montarFiltro(req) {
    const q = req.query || {};
    const onde = ['1 = 1'];
    const repl = {};
    const api = texto(q.api).toUpperCase();
    if (api) { onde.push('p.API = :api'); repl.api = api; }
    const empresa = Number(q.empresa) || 0;
    if (empresa) { onde.push('p.EMPRESA_ID = :empresa'); repl.empresa = empresa; }
    const situacao = texto(q.situacao);
    if (situacao === 'erro') onde.push("IFNULL(p.RESULTADO, '') <> ''");
    if (situacao === 'aguardando') onde.push("IFNULL(p.RESULTADO, '') = ''");
    const busca = texto(q.busca);
    if (busca) {
        onde.push('(CAST(p.ID_OBJETO AS CHAR) = :exato OR p.RESULTADO LIKE :busca OR TRIM(cr.DOCUMENTO) LIKE :busca OR cl.NOME LIKE :busca OR cl.APELIDO LIKE :busca)');
        repl.exato = busca; repl.busca = `%${busca}%`;
    }
    // Filtro avançado: só campos do catálogo (pendencias_integracao_filtros.js); valores como parâmetros (:fa0, :fa1...)
    if (q.avancado) {
        try {
            const compilado = compilar(q.avancado, filtrosTela.campos(), { permitido: await filtrosTela.permitido(req) });
            if (compilado.sql) { onde.push(`(${compilado.sql})`); Object.assign(repl, compilado.repl); }
        } catch (erro) {
            if (erro instanceof ErroFiltro) throw new ErroAvancado(erro.message);
            throw erro;
        }
    }
    return { sql: `WHERE ${onde.join(' AND ')} ${await filiais.condicao(req, 'p.EMPRESA_ID')}`, repl };
}

const JUNCOES = () => `LEFT JOIN ${P()}_financeiro.ct_receb cr ON p.OBJETO = 'CONTA_RECEBER' AND cr.CODIGO = p.ID_OBJETO
	LEFT JOIN ${P()}_publico.cad_clie cl ON cl.CODIGO = cr.CLIENTE
	LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = p.EMPRESA_ID`;

async function consultar(req, { todas = false } = {}) {
    const q = req.query || {};
    const { sql, repl } = await montarFiltro(req);
    const [{ total }] = await db_principal.query(`SELECT COUNT(*) total FROM ${P()}_principal.pendencias_integracao p ${JUNCOES()} ${sql}`, { type: QueryTypes.SELECT, replacements: repl });
    if (String(q.somente_total) === '1') return { total: Number(total) };
    let ordem = 'p.DATA_CADASTRO DESC, p.ID DESC';
    try {
        const o = JSON.parse(q.ordem || '[]')[0];
        if (o && ORDEM[o.campo]) ordem = `${ORDEM[o.campo]} ${String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}, p.ID DESC`;
    } catch (e) { /* ordem padrão */ }
    const inicio = Math.max(0, Number(q.offset) || 0);
    const limite = todas ? 100000 : Math.min(500, Math.max(1, Number(q.limit) || 50));
    const linhas = await db_principal.query(`SELECT p.ID id, p.API api, p.OBJETO objeto, p.ID_OBJETO id_objeto, p.EMPRESA_ID empresa, e.NOME_FANTASIA empresa_nome,
		DATE_FORMAT(p.DATA_CADASTRO, '%Y-%m-%d %H:%i:%s') data_cadastro, DATE_FORMAT(NULLIF(p.DATA_INTEGRACAO, '0000-00-00 00:00:00'), '%Y-%m-%d %H:%i:%s') data_integracao,
		p.RESULTADO resultado, p.CONTEUDO_JSON conteudo, TRIM(cr.DOCUMENTO) documento, cr.VALOR valor, IFNULL(cr.VALOR_PAGO, 0) valor_pago,
		DATE_FORMAT(cr.VENCIMENTO, '%Y-%m-%d') vencimento, IFNULL(NULLIF(TRIM(cl.APELIDO), ''), cl.NOME) cliente_nome
		FROM ${P()}_principal.pendencias_integracao p ${JUNCOES()} ${sql} ORDER BY ${ordem} LIMIT ${inicio}, ${limite}`, { type: QueryTypes.SELECT, replacements: repl });
    const data = linhas.map((l) => {
        let conteudo = {};
        try { conteudo = l.conteudo ? JSON.parse(l.conteudo) : {}; } catch (e) { conteudo = {}; }
        const eventos = Array.isArray(conteudo.eventos) ? conteudo.eventos : [];
        return {
            id: l.id, api: l.api, api_nome: nomeApi(l.api), objeto: l.objeto, objeto_nome: NOMES_OBJETO[l.objeto] || l.objeto, id_objeto: l.id_objeto,
            empresa: l.empresa, empresa_nome: l.empresa_nome || '', data_cadastro: l.data_cadastro, data_integracao: l.data_integracao,
            situacao: texto(l.resultado) ? 'erro' : 'aguardando', resultado: texto(l.resultado), tentativas: Number(conteudo.tentativas) || 0,
            origem: conteudo.origem === 'SAXWEB' || l.api === 'XKEYCHAT' ? 'SAX Web' : 'SAX desktop', ultimo_evento: eventos.length ? eventos[eventos.length - 1].evento : '',
            documento: l.documento || '', cliente_nome: l.cliente_nome || '', valor: l.valor === null ? null : Number(l.valor), valor_pago: Number(l.valor_pago) || 0, vencimento: l.vencimento,
            reprocessa_na_web: l.api === 'PROJURIS' && l.objeto === 'CONTA_RECEBER',
        };
    });
    return { total: Number(total), data };
}

module.exports.listar = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar as pendências de integração', 'consultar');
        res.json(await consultar(req));
    } catch (erro) {
        if (erro instanceof ErroAvancado) return res.status(422).json({ message: erro.message, erros: [erro.message] });
        console.error('Erro em pendencias_integracao.listar:', erro);
        res.status(500).json({ message: 'Erro ao consultar as pendências de integração.' });
    }
};
module.exports.consultar = consultar;

module.exports.apis = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar as pendências de integração', 'consultar');
        const linhas = await db_principal.query(`SELECT p.API api, COUNT(*) qtd FROM ${P()}_principal.pendencias_integracao p WHERE 1 = 1 ${await filiais.condicao(req, 'p.EMPRESA_ID')}
			GROUP BY p.API ORDER BY p.API`, { type: QueryTypes.SELECT });
        res.json({ data: linhas.map((l) => ({ codigo: l.api, nome: nomeApi(l.api), quantidade: Number(l.qtd) })) });
    } catch (erro) {
        console.error('Erro em pendencias_integracao.apis:', erro);
        res.status(500).json({ message: 'Erro ao consultar as integrações.' });
    }
};

/** GET /pendencias_integracao/filtros — campos do filtro avançado, com integrações, tipos de registro e empresas que têm pendências. */
module.exports.filtros = async function (req, res) {
    try {
        if (!await pode(req, 'consultar')) return semPermissao(res, 'consultar as pendências de integração', 'consultar');
        const condicao = await filiais.condicao(req, 'p.EMPRESA_ID');
        const [apis, objetos, empresas] = await Promise.all([
            db_principal.query(`SELECT DISTINCT p.API api FROM ${P()}_principal.pendencias_integracao p WHERE 1 = 1 ${condicao} ORDER BY p.API`, { type: QueryTypes.SELECT }),
            db_principal.query(`SELECT DISTINCT p.OBJETO objeto FROM ${P()}_principal.pendencias_integracao p WHERE 1 = 1 ${condicao} ORDER BY p.OBJETO`, { type: QueryTypes.SELECT }),
            db_principal.query(`SELECT DISTINCT p.EMPRESA_ID empresa, e.NOME_FANTASIA nome FROM ${P()}_principal.pendencias_integracao p
				LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = p.EMPRESA_ID WHERE 1 = 1 ${condicao} ORDER BY p.EMPRESA_ID`, { type: QueryTypes.SELECT }),
        ]);
        // ProJuris e Título a receber sempre aparecem (a fila pode estar vazia agora)
        const codigosApi = [...new Set(['PROJURIS', ...apis.map((l) => l.api).filter(Boolean)])];
        const codigosObjeto = [...new Set(['CONTA_RECEBER', ...objetos.map((l) => l.objeto).filter(Boolean)])];
        res.json(await filtrosTela.montarCatalogo(req, {
            integracoes: codigosApi.map((codigo) => ({ codigo, nome: nomeApi(codigo) })),
            objetos: codigosObjeto.map((codigo) => ({ codigo, nome: NOMES_OBJETO[codigo] || codigo })),
            empresas: empresas.map((l) => ({ codigo: l.empresa, nome: texto(l.nome) })),
        }));
    } catch (erro) {
        console.error('Erro em pendencias_integracao.filtros:', erro);
        res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
    }
};

async function escolhidas(req) {
    const ids = (Array.isArray(req.body && req.body.ids) ? req.body.ids : []).map(Number).filter((n) => n > 0);
    if (!ids.length) return { ids, linhas: [] };
    const linhas = await db_principal.query(`SELECT p.ID id, p.API api, p.OBJETO objeto, p.ID_OBJETO id_objeto, p.EMPRESA_ID empresa, p.RESULTADO resultado, p.VALOR valor
		FROM ${P()}_principal.pendencias_integracao p WHERE p.ID IN (:ids) ${await filiais.condicao(req, 'p.EMPRESA_ID')}`, { type: QueryTypes.SELECT, replacements: { ids } });
    return { ids, linhas };
}

module.exports.reprocessar = async function (req, res) {
    if (!await pode(req, 'reprocessar')) return semPermissao(res, 'enviar as pendências ao ProJuris', 'reprocessar');
    try {
        const { ids, linhas } = await escolhidas(req);
        if (!ids.length) return res.status(422).json({ message: 'Escolha as pendências a enviar.' });
        if (linhas.length !== ids.length) return res.status(404).json({ message: 'Alguma pendência não existe mais ou é de empresa não liberada para você. Atualize a lista.' });
        const outras = linhas.filter((l) => !(l.api === 'PROJURIS' && l.objeto === 'CONTA_RECEBER'));
        if (outras.length) {
            return res.status(422).json({ message: `Pelo SAX Web só são enviadas as pendências do ProJuris. As de ${[...new Set(outras.map((l) => nomeApi(l.api)))].join(', ')} continuam no SAX desktop (Integrações SAX)${outras.some((l) => l.api === 'XKEYCHAT') ? '; as do XKEYchat são reenviadas em Integrações > Envios do XKEYchat' : ''}.`, ids: outras.map((l) => l.id) });
        }
        const r = await fila.processar({ ids, manual: true, req });
        if (r.ocupado) return res.status(409).json({ message: 'A fila do ProJuris está sendo enviada agora pela rotina automática. Tente de novo em instantes.' });
        await auditoria.logDesktop(req, '5', `PENDENCIAS PROJURIS REPROCESSADAS PELO SAX WEB: ${ids.join(',')} - ${r.enviadas} ENVIADA(S), ${r.erros} COM ERRO`.slice(0, 1000));
        res.json({ message: `${r.enviadas} pendência(s) enviada(s)${r.erros ? `, ${r.erros} com erro (veja o motivo na lista)` : ''}.`, ...r });
    } catch (erro) {
        console.error('Erro em pendencias_integracao.reprocessar:', erro);
        res.status(500).json({ message: 'Erro ao enviar as pendências.' });
    }
};

module.exports.excluir = async function (req, res) {
    if (!await pode(req, 'excluir')) return semPermissao(res, 'excluir pendências do ProJuris', 'excluir');
    try {
        const { ids, linhas } = await escolhidas(req);
        if (!ids.length) return res.status(422).json({ message: 'Escolha as pendências a excluir.' });
        if (linhas.length !== ids.length) return res.status(404).json({ message: 'Alguma pendência não existe mais ou é de empresa não liberada para você. Atualize a lista.' });
        const outras = linhas.filter((l) => l.api !== 'PROJURIS');
        if (outras.length) {
            // Tudo ou nada: nenhuma é excluída
            return res.status(409).json({
                message: `Nenhuma pendência foi excluída: pelo SAX Web só são excluídas as do ProJuris. Desmarque as de ${[...new Set(outras.map((l) => nomeApi(l.api)))].join(', ')} (excluídas no SAX desktop, Integrações SAX).`,
                ids: outras.map((l) => l.id),
            });
        }
        await db_principal.query(`DELETE FROM ${P()}_principal.pendencias_integracao WHERE ID IN (:ids)`, { type: QueryTypes.DELETE, replacements: { ids } });
        for (const l of linhas) {
            await auditoria.registrar(req, {
                tabela: 'pendencias_integracao', entidade: 'Pendência de integração', registroId: l.id, acao: 'E', descricao: `${nomeApi(l.api)}, ${NOMES_OBJETO[l.objeto] || l.objeto} ${l.id_objeto}`,
                antes: { integracao: nomeApi(l.api), objeto: l.objeto, codigo: l.id_objeto, empresa: l.empresa, resultado: l.resultado },
                rotulos: { integracao: 'Integração', objeto: 'Objeto', codigo: 'Código', empresa: 'Empresa', resultado: 'Resultado' },
            });
            await auditoria.logDesktop(req, '5', `O OBJETO ${l.objeto} - ID: ${l.id_objeto}MENSAGEM: ${texto(l.resultado).slice(0, 300)} -ProJuris-  FOI EXCLUIDO MANUALMENTE (SAX WEB)`.slice(0, 1000));
        }
        res.json({ message: `${linhas.length} pendência(s) excluída(s). Os títulos não serão mais enviados ao ProJuris por elas.` });
    } catch (erro) {
        console.error('Erro em pendencias_integracao.excluir:', erro);
        res.status(500).json({ message: 'Erro ao excluir as pendências.' });
    }
};

module.exports._interno = { PERMISSOES, nomeApi, montarFiltro, ORDEM };
