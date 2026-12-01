const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const recibos = require('../../services/imobiliaria/recibo_proprietario');
const ordens = require('../../services/imobiliaria/ordem_repasse');
const filtrosRecibo = require('./recibo_proprietario_filtros');
const parametros = require('../../utils/parametros_cliente');

/*
 * Imobiliária > Recibos > Consulta recibos do proprietário: só a parte HTTP (permissão, empresas liberadas, leitura da
 * requisição, resposta e auditoria). As regras ficam em services/imobiliaria/recibo_proprietario.js. Tudo segue as
 * empresas liberadas ao usuário (Colaboradores > Liberação de filial) pela empresa do título (P.FILIAL).
 * Permissão única, como o desktop (Cad.Permissao('457', '01')): consultar, exportar, emitir e enviar por e-mail.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Imobiliária > Relatórios > 457 - Gerenciais (IMOBILIARIA-TREEVIEW.TRV)
const PERMISSAO = { codigo: '457.01', funcao: 'Acessar (457.01)', acao: 'consultar e emitir os recibos do proprietário' };
const caminho = `Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Imobiliária &gt; Relatórios &gt; 457 - Gerenciais &gt; Marcar ${PERMISSAO.funcao}`;
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409 };

// Auditoria (xlog.log_alteracao): a ligação título x ordem, com os nomes da tela
const LOG = {
	tabela: 'contrato_adm_ct_pagar',
	entidade: 'Recibo do proprietário',
	rotulos: { emissao: 'Emissão do recibo', usuario: 'Usuário emissor', envio: 'Envio do e-mail' },
};
const paraLog = (s) => ({
	emissao: recibos.br(s.data_emissao_recibo),
	usuario: Number(s.usuario) ? `${s.usuario}${s.usuario_nome ? ` - ${s.usuario_nome}` : ''}` : '',
	envio: recibos.br(s.data_envio_email),
});

async function barrarSemPermissao(req, res) {
	if (await helper.verificarPermissao(PERMISSAO.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${PERMISSAO.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho}</small>`,
		permissao: PERMISSAO.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof recibos.ErroRecibo || erro instanceof ordens.ErroOrdem) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Recibos do proprietário: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const filtroFilial = (req) => filiais.condicao(req, 'P.FILIAL');

/** Ação com a permissão 457.01: devolve o resultado de `executar(req, filtro)` ou responde o erro. */
function comPermissao(contexto, executar) {
	return async function (req, res) {
		try {
			if (await barrarSemPermissao(req, res)) return;
			res.json(await executar(req, await filtroFilial(req)));
		} catch (erro) {
			responderErro(res, erro, contexto);
		}
	};
}

/** GET /recibo_proprietario — listagem. */
module.exports.index = comPermissao('carregar os recibos do proprietário',
	async (req, filtro) => recibos.listar(req.query, { permitido: await filtrosRecibo.permitido(req), filtroFilial: filtro }));

/** GET /recibo_proprietario/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosRecibo.catalogo(req, res);

/** GET /recibo_proprietario/opcoes — empresas liberadas e modelos de e-mail. */
module.exports.opcoes = async function (req, res) {
	try {
		const [empresas, doLogin] = await Promise.all([filtrosRecibo.empresasLiberadas(req), parametros.empresaDoLogin().catch(() => null)]);
		res.json(await recibos.opcoes(empresas, doLogin && doLogin.filial));
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};

/** GET /recibo_proprietario/:id/resumo — prévia. */
module.exports.resumo = comPermissao('carregar o resumo do recibo', (req, filtro) => recibos.resumo(req.params.id, filtro));

/** GET /recibo_proprietario/recibos?ids= — dados dos recibos dos registros escolhidos (não grava nada). */
module.exports.recibos = comPermissao('montar os recibos do proprietário', async (req, filtro) => {
	const r = await recibos.recibos(req.query.ids, filtro, req.query);
	delete r.linhas;
	return r;
});

/** POST /recibo_proprietario/emissao { ids, referencia_alterada } — grava a emissão (só ordem faturada). */
module.exports.emissao = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		const corpo = req.body || {};
		const r = await recibos.registrarEmissao(corpo.ids, await filtroFilial(req), req.userId);
		for (const g of r.gravados) {
			await auditoria.registrar(req, {
				...LOG, registroId: g.linha.id, acao: 'A', descricao: `${recibos.descrever(g.linha)} - recibo emitido`,
				antes: paraLog(g.antes), depois: paraLog(g.depois),
			});
		}
		if (r.gravados.length) {
			const codigos = r.gravados.map((g) => g.linha.titulo).join(', ');
			await auditoria.logDesktop(req, '5', r.gravados.length > 1 || corpo.lote
				? `IMOBILIARIA - EMISSÃO DO RECIBO DO PROPRIETÁRIO EM LOTE. Códigos pagar: ${codigos}`
				: `IMOBILIARIA - EMISSÃO DO RECIBO DO PROPRIETÁRIO. Código pagar: ${codigos} Ordem: ${r.gravados[0].linha.ordem}`);
			const referencia = String(corpo.referencia || '').trim();
			const l = r.gravados[0].linha;
			if (r.gravados.length === 1 && referencia && referencia !== String(corpo.referencia_padrao || '').trim()) {
				await auditoria.logDesktop(req, '5', `EMISSÃO DO RECIBO PROPRIETÁRIO. ALTERAÇÃO DA REFERÊNCIA DO RECIBO. Ordem: ${l.ordem}-${l.ordem_descricao} ref.Mes/Ano: ${l.mes_referencia} alterado para (${referencia})`);
			}
		}
		res.json({
			gravados: r.gravados.map((g) => ({ id: g.linha.id, titulo: g.linha.titulo, ordem: g.linha.ordem })),
			ignorados: r.ignorados,
			message: r.gravados.length ? `Emissão do recibo gravada em ${r.gravados.length} título(s).` : 'Nenhuma emissão gravada (só a de ordem faturada é gravada).',
		});
	} catch (erro) {
		responderErro(res, erro, 'gravar a emissão do recibo');
	}
};

/** POST /recibo_proprietario/:id/enviar { pdf, modelo, mensagem, somente_montar } — envia o recibo por e-mail. */
module.exports.enviar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		const corpo = req.body || {};
		const enviar = !(corpo.somente_montar === true || corpo.somente_montar === 'S' || corpo.somente_montar === '1');
		const r = await recibos.enviarEmail(req.params.id, await filtroFilial(req), corpo, { usuario: req.userId, enviar });
		const l = r.linha;
		if (r.enviado) {
			await auditoria.logDesktop(req, '5', `ENVIO DE EMAIL - RECIBO DO PROPRIETÁRIO: ${l.proprietario}-${l.proprietario_nome} Ordem: ${l.ordem}`);
			await auditoria.registrar(req, {
				...LOG, registroId: l.id, acao: 'A', descricao: `${recibos.descrever(l)} - recibo enviado por e-mail`,
				antes: paraLog(r.antes), depois: paraLog(r.depois),
			});
		}
		res.json({
			enviado: r.enviado, mensagem: r.mensagem,
			proprietario: { codigo: l.proprietario, nome: l.proprietario_nome, email: l.proprietario_email },
			message: r.enviado ? `Recibo enviado para ${l.proprietario_email}.` : 'Mensagem montada (não enviada).',
		});
	} catch (erro) {
		responderErro(res, erro, 'enviar o recibo por e-mail');
	}
};

// ---------------------------------------------------------------- Relatório recibo do proprietário (Imobiliária > Recibos)
// Tela do desktop TFRM_RelRepasseAlugueis (u_relRepasseAlugueis.pas): o recibo de uma ordem de repasse inteira ou de um
// proprietário. Mesmas regras, auditoria e log do desktop do recibo das Ordens de repasse (services/imobiliaria/
// ordem_repasse_relatorios.js), com a permissão desta tela (457.01) e as empresas liberadas pela empresa da ordem.

const SITUACOES_ORDEM = { P: 'Prévia', F: 'Faturada' };

/** GET /recibo_proprietario/ordens — busca de ordens de repasse do modal: prévias e faturadas (situacao=todas: qualquer uma). */
module.exports.ordens = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res)) return;
		const q = req.query || {};
		const situacao = String(q.situacao || '').toUpperCase() === 'TODAS' ? ''
			: String(q.situacao || 'P,F').toUpperCase().split(',').filter((s) => SITUACOES_ORDEM[s]).join(',') || 'P,F';
		const limite = Math.min(Math.max(parseInt(q.limit, 10) || 20, 1), 100);
		const r = await ordens.listar(
			{ texto: q.texto, filial: q.filial, situacao, offset: q.offset, limit: limite, ids: q.ids },
			{ permitido: () => false, filtroFilial: await filiais.condicao(req, 'O.LIG_ID_FILIAL') },
		);
		res.json({
			total: r.total,
			data: r.data.map((o) => ({
				codigo: o.codigo, numero: o.numero, descricao: o.descricao, filial: o.filial, empresa_nome: o.empresa_nome,
				situacao: o.situacao, situacao_nome: o.situacao_nome, mes_referencia: o.mes_referencia, data_refer_fatur: o.data_refer_fatur || '',
				data_faturamento: o.data_faturamento || '', qtd_proprietarios: o.qtd_proprietarios, total_valor: o.total_valor,
			})),
		});
	} catch (erro) {
		responderErro(res, erro, 'buscar as ordens de repasse');
	}
};

// Opções, recibo, emissão e envio da ordem: as mesmas rotas das Ordens de repasse, com a permissão 457.01
const reciboDaOrdem = require('./ordem_repasse')._comum.rotasRecibo(barrarSemPermissao, 'ordem');
/** GET /recibo_proprietario/ordem/:ordem/opcoes */
module.exports.ordemOpcoes = reciboDaOrdem.opcoes;
/** GET /recibo_proprietario/ordem/:ordem/recibo */
module.exports.ordemRecibo = reciboDaOrdem.recibo;
/** POST /recibo_proprietario/ordem/:ordem/emissao */
module.exports.ordemEmissao = reciboDaOrdem.emissao;
/** POST /recibo_proprietario/ordem/:ordem/enviar */
module.exports.ordemEnviar = reciboDaOrdem.enviar;
