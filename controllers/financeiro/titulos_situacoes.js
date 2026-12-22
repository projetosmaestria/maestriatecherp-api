const db_financeiro = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const auditoria = require('../../utils/auditoria');
const b = require('../../services/financeiro/baixa/banco');
const situacoes = require('../../services/financeiro/titulo_situacoes');
const receber = require('./contas_receber');
const pagar = require('./contas_pagar');
const { enviadoAoBanco } = require('./contas_receber_alteracao')._interno;
const { visiveisPara } = require('./contas_pagar_alteracao')._interno;

/*
 * Situações de cobrança dos títulos (Mais ações da linha, da prévia e dos marcados), tudo ou nada:
 *
 *   POST /contas_receber/situacoes/previa   confere: títulos, os que impedem (com o motivo) e os avisos
 *   POST /contas_receber/situacoes          grava: cartório e protesto (102.16), caução (102.18), perdido (102.11)
 *   POST /contas_pagar/situacoes/previa     idem
 *   POST /contas_pagar/situacoes            grava: perdido (102.11, como o desktop) e aceite (115.09)
 *
 * Corpo: { codigos: [..], acao, data?, motivo?, tipo_pagamento?, perc_multa?, perc_juros?, confirmar? }
 * Título que o usuário não vê: 404. Algum título impede: 409 com a lista e nada é gravado. Há aviso (a ação encerra outra
 * situação ou o boleto segue no banco) e falta `confirmar: true`: 409 com `confirmar` e os avisos.
 * Regras e gravações: services/financeiro/titulo_situacoes.js.
 */

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const escapar = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pode = async (req, codigo) => helper.ehSupervisor(req.supervisor) || !!req.restrito || !!(await helper.verificarPermissao(codigo, req.userId));
const listaCodigos = (lista) => [...new Set((Array.isArray(lista) ? lista : String(lista || '').split(','))
	.map((c) => Number(helper.verificarDecodificarPk(c))).filter((c) => Number.isInteger(c) && c > 0))];
const data = (t, c) => `IF(${t}.${c} > '1900-01-01', DATE_FORMAT(${t}.${c}, '%Y-%m-%d'), '')`;
// "enviado para cartório" -> "enviados para cartório"; "com aceite registrado" não muda
const plural = (feito) => feito.replace(/^(\S+ado)\b/, '$1s');
const recusa = (status, message, extra = {}) => Object.assign(new Error(message), { recusa: { status, message, ...extra } });

const LADO = {
	R: { rota: 'contas_receber', pessoa: 'cliente', log: () => receber.LOG },
	P: { rota: 'contas_pagar', pessoa: 'fornecedor', log: () => pagar._cadastro.LOG },
};
const ROTULOS = {
	situacao_cartorio: 'Em cartório desde', situacao_protesto: 'Enviado para protesto em', situacao_protesto_saida: 'Retirado do protesto em',
	situacao_caucao: 'Em caução desde', situacao_perdido: 'Perdido desde', situacao_motivo: 'Motivo do perdido',
	situacao_aceite: 'Aceite', situacao_multa: '% de multa', situacao_juros: '% de juros', situacao_tipo: 'Tipo de pagamento',
};

/** Títulos com o que as regras usam; na gravação, com trava das linhas. */
function lerTitulos(tipo, codigos, transaction = null) {
	const trava = transaction ? ' FOR UPDATE' : '';
	if (tipo === 'R') {
		return b.consultar(`SELECT cr.CODIGO codigo, cr.FILIAL filial, TRIM(cr.DOCUMENTO) documento, cr.PARCELA parcela, cr.CLIENTE cliente, cr.VENDEDOR vendedor, cr.CHAVE_MVTO chave_mvto,
				cr.VALOR valor, cr.VALOR_PAGO valor_pago, ${data('cr', 'DATA_PGTO')} data_pagamento, ${data('cr', 'VENCIMENTO')} vencimento, cr.AGRUP_DESTINO agrup_destino,
				${data('cr', 'CARTORIO')} cartorio, ${data('cr', 'CAUCAO')} caucao, ${data('cr', 'INADIMPLENCIA')} perdido, cr.OBS_PERDIDO motivo,
				${data('cr', 'DATA_PROTESTO_ENT')} protesto_ent, ${data('cr', 'DATA_PROTESTO_SAI')} protesto_sai,
				TRIM(cr.NUM_BLOQUETO) num_bloqueto, cr.EM_REMESSA em_remessa_banco, cr.BAIXADO_API baixado_api,
				IF(IFNULL(TRIM(cr.BOLETO_API_ID), '') <> '' OR cr.DATA_REGISTRO_BOLETO_API IS NOT NULL, 'S', 'N') boleto_api,
				(SELECT COALESCE(NULLIF(TRIM(c.NOME), ''), TRIM(c.APELIDO)) FROM ${b.PUB()}.cad_clie c WHERE c.CODIGO = cr.CLIENTE) pessoa
			FROM ${b.FIN()}.ct_receb cr WHERE cr.CODIGO IN (:codigos) ORDER BY cr.VENCIMENTO, cr.CODIGO${trava}`, { codigos }, transaction);
	}
	return b.consultar(`SELECT p.CODIGO codigo, p.FILIAL filial, TRIM(p.DOCUMENTO) documento, p.PARCELA parcela, p.FORNECEDOR fornecedor, p.CHAVE_MVTO chave_mvto, p.LIBERADO_PAGAMENTO liberado_pagamento,
			p.VALOR valor, p.VALOR_PAGO valor_pago, ${data('p', 'DATA_PGTO')} data_pagamento, ${data('p', 'VENCIMENTO')} vencimento, p.AGRUP_DESTINO agrup_destino,
			${data('p', 'INADIMPLENCIA')} perdido, p.ACEITE aceite, p.PERC_MULTA multa, p.PERC_JUROS juros, p.TIPO_PAGAMENTO tipo,
			(SELECT TRIM(x.NOME) FROM ${b.FIN()}.tip_rece x WHERE x.CODIGO = p.TIPO_PAGAMENTO LIMIT 1) tipo_nome,
			EXISTS (SELECT 1 FROM ${b.FIN()}.tip_rece x WHERE x.CODIGO = p.TIPO_PAGAMENTO AND IFNULL(x.ATIVO, 'S') <> 'N') tipo_ativo,
			(SELECT COALESCE(NULLIF(TRIM(f.RAZAO_SOCIAL), ''), TRIM(f.NOME_FANTASIA)) FROM ${b.PUB()}.cad_forn f WHERE f.CODIGO = p.FORNECEDOR) pessoa
		FROM ${b.FIN()}.ct_pagar p WHERE p.CODIGO IN (:codigos) ORDER BY p.VENCIMENTO, p.CODIGO${trava}`, { codigos }, transaction);
}

/** Só os títulos que o usuário vê na tela (empresa, vendedor/fornecedor, origem e aprovação). */
async function visiveis(req, tipo, titulos) {
	if (tipo === 'R') {
		const acesso = await receber.acessoRecebimentos(req);
		if (!acesso.permitido) throw recusa(403, receber.avisoPermissao('consultar o contas a receber', receber.PERMISSAO.consultar), { permissao: '102.01' });
		const permitidas = await filiais.permitidas(req);
		// Com a 142.04 os recebidos somem da tela; aqui entram para a resposta dizer que o título já foi recebido
		const regra = { ...acesso, ocultarBaixados: false };
		return titulos.filter((t) => (permitidas === null || permitidas.includes(n(t.filial))) && receber.tituloLiberado(regra, t));
	}
	if (!(await pode(req, '115.01'))) throw recusa(403, situacoes.aviso({ acao: 'consultar contas a pagar', caminho: `${pagar.CAMINHO_PERMISSAO} &gt; Marcar Consultar (115.01)` }), { permissao: '115.01' });
	const origem = await pagar.origemVisivel(req);
	return (await visiveisPara(req, titulos)).filter((t) => origem === 'todos' || (origem === 'faturamento' && n(t.chave_mvto) > 0) || (origem === 'manuais' && !n(t.chave_mvto)));
}

const nomeAviso = (q, um, varios) => (q === 1 ? `1 título ${um}` : `${q} títulos ${varios}`);

/** Confere o pedido. Recusa com 403, 404 ou 422; senão { itens, impedem, avisos, dados, regra }. */
async function analisar(req, tipo, corpo, { transaction = null, somentePrevia = false } = {}) {
	const acao = String(corpo.acao || '');
	const regra = situacoes.ACOES[tipo][acao];
	if (!regra) throw recusa(422, 'Ação inválida.');
	const permissao = situacoes.PERMISSOES[regra.permissao];
	if (!(await pode(req, permissao.codigo))) throw recusa(403, situacoes.aviso(permissao), { permissao: permissao.codigo });

	const codigos = listaCodigos(corpo.codigos);
	if (!codigos.length) throw recusa(422, 'Marque ao menos um título.');
	if (codigos.length > situacoes.LIMITE) throw recusa(422, `Esta ação atende até ${situacoes.LIMITE} títulos por vez; há ${codigos.length} marcados.`);

	// A prévia abre a janela antes de a pessoa preencher: motivo e datas são conferidos ao gravar
	const { erros, dados } = situacoes.lerDados(tipo, acao, somentePrevia ? { ...corpo, motivo: corpo.motivo || '-' } : corpo, receber.hoje());
	let novoTipo = null;
	if (!erros.length && dados.tipo) {
		[novoTipo] = await b.consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, ATIVO ativo FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c`, { c: dados.tipo }, transaction);
		if (!novoTipo) erros.push(`Tipo de pagamento ${dados.tipo} não encontrado.`);
		else if (String(novoTipo.ativo || '').toUpperCase() === 'N') erros.push(`O tipo de pagamento ${novoTipo.nome} está inativo.`);
	}
	if (erros.length) throw recusa(422, erros.join('<br>'), { erros });

	const titulos = await visiveis(req, tipo, await lerTitulos(tipo, codigos, transaction));
	const vistos = new Set(titulos.map((t) => Number(t.codigo)));
	const faltando = codigos.filter((c) => !vistos.has(c));
	if (faltando.length) throw recusa(404, `Título(s) não encontrado(s): ${faltando.slice(0, 20).join(', ')}${faltando.length > 20 ? '…' : ''}. Eles podem ter sido excluídos ou não estão liberados para você; atualize a lista.`);

	let remessa = new Set();
	let travaTipo = false;
	if (tipo === 'P') {
		const l = await b.consultar(`SELECT PAGAR_ID c FROM ${b.FIN()}.pagamento_titulo WHERE PAGAR_ID IN (:codigos) AND SITUACAO IN ('RE', 'AG')`, { codigos }, transaction).catch(() => []);
		remessa = new Set(l.map((x) => Number(x.c)));
		travaTipo = acao === 'aceite_dar' && !(await pode(req, '143.05'));
	}
	const itens = titulos.map((t) => ({
		t,
		codigo: Number(t.codigo),
		resultado: situacoes.avaliar(tipo, acao, {
			...t, baixado: receber.baixado(t), no_banco: tipo === 'R' && enviadoAoBanco({ ...t, em_remessa: t.em_remessa_banco }) && t.baixado_api !== 'S',
			em_remessa: remessa.has(Number(t.codigo)), tipo_ativo: !!n(t.tipo_ativo), trava_tipo: travaTipo && n(t.chave_mvto) > 0,
		}, dados),
	}));
	const impedem = itens.filter((i) => i.resultado.motivo).map((i) => ({
		codigo: helper.verificarCodificarPk(i.codigo), documento: i.t.documento || '', pessoa: i.t.pessoa || '', motivo: i.resultado.motivo,
	}));

	const avisos = [];
	const livres = itens.filter((i) => !i.resultado.motivo);
	const porSituacao = new Map();
	for (const i of livres) for (const s of i.resultado.encerra) porSituacao.set(s, (porSituacao.get(s) || 0) + 1);
	const EM = { 'cartório': 'em cartório', 'caução': 'em caução', perdido: 'como perdido', protesto: 'em protesto' };
	for (const [s, q] of porSituacao) avisos.push(`${nomeAviso(q, 'está', 'estão')} ${EM[s]}: essa situação será encerrada.`);
	const banco = livres.filter((i) => i.resultado.banco).length;
	if (banco) avisos.push(`${nomeAviso(banco, 'tem boleto no banco', 'têm boleto no banco')}: esta ação muda só o título no MaestriaTech e não envia comando ao banco.`);
	return { acao, regra, dados, itens, impedem, avisos, novoTipo };
}

function responderErro(res, erro, contexto) {
	if (erro && erro.recusa) {
		const { status, ...corpo } = erro.recusa;
		return res.status(status).json(corpo);
	}
	// Recusa de um gatilho do banco (alçada, remessa): a mensagem é a do próprio gatilho
	const sql = erro && erro.parent && erro.parent.sqlState === '45000' ? erro.parent.sqlMessage : null;
	if (sql) return res.status(409).json({ message: `Nada foi alterado: ${escapar(sql)}` });
	console.error(`Situação de títulos (${contexto}):`, erro);
	return res.status(500).json({ message: 'Erro ao gravar a situação dos títulos. Nada foi alterado.' });
}

const previa = (tipo) => async (req, res) => {
	try {
		const r = await analisar(req, tipo, req.body || {}, { somentePrevia: true });
		const [unico] = r.itens;
		res.json({
			total: r.itens.length, valor_total: r2(r.itens.reduce((s, i) => s + n(i.t.valor), 0)), impedem: r.impedem, avisos: r.avisos, hoje: receber.hoje(),
			limite_motivo: situacoes.LIMITE_MOTIVO,
			titulo: r.itens.length === 1 ? {
				codigo: helper.verificarCodificarPk(unico.codigo), documento: unico.t.documento || '', pessoa: unico.t.pessoa || '', valor: r2(unico.t.valor), vencimento: unico.t.vencimento || null,
				...(tipo === 'P' ? { tipo_pagamento: n(unico.t.tipo) ? { codigo: n(unico.t.tipo), nome: unico.t.tipo_nome || '', ativo: !!n(unico.t.tipo_ativo) } : null, perc_multa: n(unico.t.multa), perc_juros: n(unico.t.juros), aceite: unico.t.aceite === 'S' }
					: { motivo_perdido: unico.t.motivo || '' }),
			} : null,
		});
	} catch (erro) { responderErro(res, erro, 'prévia'); }
};

/** Os campos da situação para o log, iguais aos nomes da tela. */
const paraLog = (tipo, t) => (tipo === 'R'
	? { situacao_cartorio: b.dataBr(t.cartorio), situacao_protesto: b.dataBr(t.protesto_ent), situacao_protesto_saida: b.dataBr(t.protesto_sai), situacao_caucao: b.dataBr(t.caucao), situacao_perdido: b.dataBr(t.perdido), situacao_motivo: t.motivo || '' }
	: { situacao_perdido: b.dataBr(t.perdido), situacao_aceite: t.aceite === 'S' ? 'Sim' : 'Não', situacao_multa: n(t.multa), situacao_juros: n(t.juros), situacao_tipo: n(t.tipo) ? `${t.tipo_nome || ''} (${t.tipo})`.trim() : '' });

const gravar = (tipo) => async (req, res) => {
	try {
		const corpo = req.body || {};
		const r = await db_financeiro.transaction(async (transaction) => {
			const a = await analisar(req, tipo, corpo, { transaction });
			if (a.impedem.length) {
				const linhas = a.impedem.slice(0, 20).map((i) => `- ${i.codigo}${i.documento ? ` (doc. ${escapar(i.documento)})` : ''}: ${escapar(i.motivo)}`);
				throw recusa(409, `Nada foi alterado. ${a.impedem.length === 1 ? '1 título impede' : `${a.impedem.length} títulos impedem`} a ação:<br>${linhas.join('<br>')}${a.impedem.length > 20 ? '<br>…' : ''}`, { impedem: a.impedem });
			}
			if (a.avisos.length && corpo.confirmar !== true) throw recusa(409, a.avisos.join('<br>'), { confirmar: true, avisos: a.avisos });
			for (const i of a.itens) await situacoes.gravar(transaction, tipo, i.codigo, i.resultado, a.dados.data);
			return a;
		});

		// Auditoria depois do commit: um registro por título e o resumo no log do desktop
		const codigos = r.itens.map((i) => i.codigo);
		const depois = new Map((await lerTitulos(tipo, codigos)).map((t) => [Number(t.codigo), t]));
		const LOG = LADO[tipo].log();
		for (const i of r.itens) {
			const d = depois.get(i.codigo) || i.t;
			const antesLog = paraLog(tipo, i.t);
			const depoisLog = paraLog(tipo, d);
			// ct_pagar não tem coluna para o motivo do perdido: ele fica no histórico de alterações
			if (tipo === 'P' && r.dados.motivo) { antesLog.situacao_motivo = ''; depoisLog.situacao_motivo = r.dados.motivo; }
			await auditoria.registrar(req, {
				tabela: LOG.tabela, entidade: LOG.entidade, registroId: i.codigo, acao: 'A', rotulos: { ...LOG.rotulos, ...ROTULOS },
				antes: antesLog, depois: depoisLog, descricao: `doc. ${i.t.documento || ''} - ${r.regra.feito}`.trim(),
			});
		}
		const detalhe = [r.dados.data ? `DATA=${b.dataBr(r.dados.data)}` : '', r.dados.motivo ? `MOTIVO=${r.dados.motivo}` : ''].filter(Boolean).join('; ');
		await auditoria.logDesktop(req, '2', `${r.regra.log} - MaestriaTech - CODIGOS=${codigos.join(',')}${detalhe ? `; ${detalhe}` : ''}`.slice(0, 5000));

		const q = codigos.length;
		res.json({ message: q === 1 ? `Título ${codigos[0]} ${r.regra.feito}.` : `${q} títulos ${plural(r.regra.feito)}.`, alterados: q });
	} catch (erro) { responderErro(res, erro, 'gravação'); }
};

module.exports = {
	receber: { previa: previa('R'), gravar: gravar('R') },
	pagar: { previa: previa('P'), gravar: gravar('P') },
};
