const b = require('./baixa/banco');

/*
 * Situações de cobrança do título (Mais ações de Recebimentos e de Pagamentos), com as gravações do SAX desktop
 * (FINANCEIRO/Cartorio.pas, Caucao.pas, Perdido.pas e Aceite.pas). Decisões em docs/titulos_situacoes/01_levantamento.md.
 *
 *   Recebimentos (ct_receb): CARTORIO, DATA_PROTESTO_ENT, DATA_PROTESTO_SAI, CAUCAO, INADIMPLENCIA (perdido), OBS_PERDIDO
 *   Pagamentos (ct_pagar):   INADIMPLENCIA (perdido), ACEITE, PERC_MULTA, PERC_JUROS, TIPO_PAGAMENTO
 *   ct_receb_cartorio:       entrada e saída do cartório; a cobrança automática do desktop lê os que não têm saída
 *
 * Uma situação por vez: a nova encerra a anterior (cartório, caução ou perdido) e a tela avisa antes. As funções daqui
 * não leem a requisição: recebem o título lido e devolvem o motivo que impede, os avisos e as colunas a gravar.
 */

const ZERO = '0000-00-00';
const LIMITE = 500;
const LIMITE_MOTIVO = 1000;
const n = (v) => Number(v) || 0;
const sim = (v) => String(v ?? '').trim().toUpperCase() === 'S';

const RAIZ = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro';
const RECEBER = `${RAIZ} &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral`;
const PAGAR = `${RAIZ} &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral`;
const PERMISSOES = {
	cartorio: { codigo: '102.16', acao: 'enviar ou retirar títulos de cartório e protesto', caminho: `${RECEBER} &gt; Marcar Em Cartório (102.16)` },
	caucao: { codigo: '102.18', acao: 'enviar ou retirar títulos de caução', caminho: `${RECEBER} &gt; Marcar Em Caução (102.18)` },
	// O desktop usa a 102.11 também em Pagamentos
	perdido: { codigo: '102.11', acao: 'marcar ou estornar títulos perdidos', caminho: `${RECEBER} &gt; Marcar Perdido (102.11)` },
	aceite: { codigo: '115.09', acao: 'dar ou retirar o aceite de pagamentos', caminho: `${PAGAR} &gt; Marcar Aceite (115.09)` },
	anexosReceber: { codigo: '102.26', acao: 'usar os anexos dos títulos a receber', caminho: `${RECEBER} &gt; Marcar Anexos (102.26)` },
	anexosPagar: { codigo: '115.17', acao: 'usar os anexos dos títulos a pagar', caminho: `${PAGAR} &gt; Marcar Anexos (115.17)` },
};
const aviso = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>`;

/** Ações por lado do título: permissão, se pede data e motivo, e o texto do resultado e do log do desktop. */
const ACOES = {
	R: {
		cartorio_enviar: { permissao: 'cartorio', data: true, feito: 'enviado para cartório', log: 'RECEBIMENTO (EM CARTÓRIO)' },
		cartorio_retirar: { permissao: 'cartorio', data: true, feito: 'retirado do cartório', log: 'RETIRADA (DO CARTÓRIO)' },
		protesto_enviar: { permissao: 'cartorio', data: true, feito: 'enviado para protesto', log: 'RECEBIMENTO (EM PROTESTO)' },
		protesto_retirar: { permissao: 'cartorio', data: true, feito: 'retirado do protesto', log: 'RETIRADA (DO PROTESTO)' },
		caucao_enviar: { permissao: 'caucao', data: true, feito: 'enviado para caução', log: 'RECEBIMENTO (EM CAUÇÃO)' },
		caucao_retirar: { permissao: 'caucao', feito: 'retirado da caução', log: 'RECEBIMENTO (ESTORNO CAUÇÃO)' },
		perdido_marcar: { permissao: 'perdido', data: true, motivo: true, feito: 'marcado como perdido', log: 'RECEBIMENTO (PERDIDO)' },
		perdido_estornar: { permissao: 'perdido', feito: 'estornado de perdido', log: 'RECEBIMENTO (ESTORNO PERDIDO)' },
	},
	P: {
		perdido_marcar: { permissao: 'perdido', data: true, motivo: true, feito: 'marcado como perdido', log: 'PAGAMENTO (PERDIDO)' },
		perdido_estornar: { permissao: 'perdido', feito: 'estornado de perdido', log: 'PAGAMENTO (ESTORNO PERDIDO)' },
		aceite_dar: { permissao: 'aceite', aceite: true, feito: 'com aceite registrado', log: 'PAGAMENTO (ACEITE)' },
		aceite_retirar: { permissao: 'aceite', feito: 'com o aceite retirado', log: 'PAGAMENTO (RETIRADA DO ACEITE)' },
	},
};

/** Em protesto: enviado e ainda não retirado (o desktop não limpa a data de envio, só preenche a de retirada). */
const emProtesto = (ent, sai) => {
	const e = b.dataValida(ent);
	const s = b.dataValida(sai);
	return !!e && (!s || s < e);
};
/** A mesma regra em SQL, para listagem e filtros. */
const sqlEmProtesto = (t = 'ct_receb') => `(${t}.DATA_PROTESTO_ENT > '1900-01-01' AND (${t}.DATA_PROTESTO_SAI IS NULL OR ${t}.DATA_PROTESTO_SAI <= '1900-01-01' OR ${t}.DATA_PROTESTO_SAI < ${t}.DATA_PROTESTO_ENT))`;

const dataExata = (v) => {
	const t = String(v ?? '');
	const d = b.dataValida(t);
	return d && d === t && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d ? d : '';
};

/** Percentual do corpo: vazio = undefined (mantém o de cada título), inválido = NaN. Aceita "2,5". */
function percentual(v) {
	if (v === undefined || v === null || String(v).trim() === '') return undefined;
	const t = String(v).trim();
	const x = typeof v === 'number' ? v : Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(x) && x >= 0 && x <= 100 ? Math.round(x * 100) / 100 : NaN;
}

/** Valida o pedido: { erros, dados: { data, motivo, tipo, multa, juros } }. `hoje` = AAAA-MM-DD. */
function lerDados(tipo, acao, corpo = {}, hoje) {
	const regra = (ACOES[tipo] || {})[acao];
	if (!regra) return { erros: ['Ação inválida.'], dados: {} };
	const erros = [];
	const dados = {};
	if (regra.data) {
		const pedida = corpo.data === undefined || corpo.data === null || corpo.data === '' ? hoje : corpo.data;
		dados.data = dataExata(pedida);
		if (!dados.data) erros.push('Informe uma data válida.');
		else if (dados.data > hoje) erros.push('A data não pode ser depois de hoje.');
	}
	if (regra.motivo) {
		// OBS_PERDIDO é latin1 no desktop: caracteres fora dele saem
		dados.motivo = String(corpo.motivo ?? '').replace(/[^\t\n\r\x20-\x7e\u00a0-\u00ff]/g, '').trim();
		if (!dados.motivo) erros.push('Informe o motivo.');
		else if (dados.motivo.length > LIMITE_MOTIVO) erros.push(`O motivo aceita até ${LIMITE_MOTIVO} caracteres.`);
	}
	if (regra.aceite) {
		const t = corpo.tipo_pagamento;
		if (t !== undefined && t !== null && String(t).trim() !== '') {
			dados.tipo = Number(t);
			if (!Number.isInteger(dados.tipo) || dados.tipo <= 0) erros.push('Tipo de pagamento inválido.');
		}
		dados.multa = percentual(corpo.perc_multa);
		dados.juros = percentual(corpo.perc_juros);
		if (Number.isNaN(dados.multa)) erros.push('A multa deve ser um percentual entre 0 e 100.');
		if (Number.isNaN(dados.juros)) erros.push('Os juros devem ser um percentual entre 0 e 100.');
	}
	return { erros, dados };
}

const encerrar = (t, menos) => [['cartorio', 'cartório'], ['caucao', 'caução'], ['perdido', 'perdido']]
	.filter(([c]) => c !== menos && t[c]).map(([, nome]) => nome);

/**
 * Aplica a regra da ação num título. `t`: { baixado, agrup_destino, cartorio, caucao, perdido, protesto_ent,
 * protesto_sai, no_banco, em_remessa, aceite, tipo, tipo_ativo } (datas AAAA-MM-DD ou '').
 * Devolve { motivo } quando impede ou { sets, cartorio: 'entrada' | 'saida' | null, encerra: [nomes], banco: boolean }.
 */
function avaliar(tipo, acao, t, dados = {}) {
	const nao = (motivo) => ({ motivo });
	if (t.baixado) return nao(tipo === 'R' ? 'Já recebido: estorne a baixa antes.' : 'Já pago: estorne a baixa antes.');
	if (n(t.agrup_destino) > 0) return nao(`Agrupado/desmembrado no título ${t.agrup_destino}: use o título de destino.`);
	const protesto = emProtesto(t.protesto_ent, t.protesto_sai);
	const br = b.dataBr;
	const ok = (sets, extra = {}) => ({ sets, cartorio: null, encerra: [], banco: tipo === 'R' && !!t.no_banco, ...extra });

	if (tipo === 'P') {
		switch (acao) {
			case 'perdido_marcar':
				if (t.perdido) return nao(`Já está como perdido desde ${br(t.perdido)}.`);
				if (t.em_remessa) return nao('Em remessa de pagamento (enviado ou agendado no banco): cancele o envio em Financeiro > Pagamentos por remessa.');
				return ok({ INADIMPLENCIA: dados.data });
			case 'perdido_estornar':
				return t.perdido ? ok({ INADIMPLENCIA: ZERO }) : nao('Não está como perdido.');
			case 'aceite_dar': {
				const novo = dados.tipo || n(t.tipo);
				if (!novo) return nao('Sem tipo de pagamento: escolha o tipo na janela do aceite.');
				if (!dados.tipo && !t.tipo_ativo) return nao('O tipo de pagamento do título está inativo: escolha outro na janela do aceite.');
				const troca = novo !== n(t.tipo);
				if (troca && t.em_remessa) return nao('Em remessa de pagamento: o tipo de pagamento não muda. Cancele o envio ou mantenha o tipo do título.');
				if (troca && t.trava_tipo) return nao('Gerado por faturamento: falta a permissão 143.05 para trocar o tipo de pagamento.');
				const sets = { ACEITE: 'S', TIPO_PAGAMENTO: novo };
				if (dados.multa !== undefined) sets.PERC_MULTA = dados.multa;
				if (dados.juros !== undefined) sets.PERC_JUROS = dados.juros;
				return ok(sets);
			}
			case 'aceite_retirar':
				// Multa, juros e tipo ficam como estão (o desktop zera)
				return sim(t.aceite) ? ok({ ACEITE: 'N' }) : nao('Não tem aceite.');
			default: return nao('Ação inválida.');
		}
	}

	switch (acao) {
		case 'cartorio_enviar':
			if (t.cartorio) return nao(`Já está em cartório desde ${br(t.cartorio)}.`);
			return ok({ CARTORIO: dados.data, CAUCAO: ZERO, INADIMPLENCIA: ZERO, OBS_PERDIDO: null }, { cartorio: 'entrada', encerra: encerrar(t, 'cartorio') });
		case 'protesto_enviar':
			if (protesto) return nao(`Já está em protesto desde ${br(t.protesto_ent)}.`);
			// O protesto não tira do cartório: é uma etapa dele
			return ok({ DATA_PROTESTO_ENT: dados.data, DATA_PROTESTO_SAI: ZERO, CAUCAO: ZERO, INADIMPLENCIA: ZERO, OBS_PERDIDO: null }, { cartorio: t.cartorio ? 'entrada' : null, encerra: encerrar(t, 'cartorio') });
		case 'cartorio_retirar':
		case 'protesto_retirar': {
			// Como no desktop, a retirada vale para os dois: sai do cartório e do protesto
			if (acao === 'cartorio_retirar' && !t.cartorio) return nao('Não está em cartório.');
			if (acao === 'protesto_retirar' && !protesto) return nao('Não está em protesto.');
			const desde = [t.cartorio, protesto ? t.protesto_ent : ''].filter(Boolean).sort().pop();
			if (dados.data < desde) return nao(`A retirada não pode ser antes do envio (${br(desde)}).`);
			return ok({ CARTORIO: ZERO, ...(protesto ? { DATA_PROTESTO_SAI: dados.data } : {}) }, { cartorio: 'saida', encerra: acao === 'cartorio_retirar' ? (protesto ? ['protesto'] : []) : (t.cartorio ? ['cartório'] : []) });
		}
		case 'caucao_enviar':
			if (t.caucao) return nao(`Já está em caução desde ${br(t.caucao)}.`);
			return ok({ CAUCAO: dados.data, CARTORIO: ZERO, DATA_PROTESTO_ENT: ZERO, DATA_PROTESTO_SAI: ZERO, INADIMPLENCIA: ZERO, OBS_PERDIDO: null },
				{ cartorio: 'saida', encerra: [...encerrar(t, 'caucao'), ...(protesto ? ['protesto'] : [])] });
		case 'caucao_retirar':
			return t.caucao ? ok({ CAUCAO: ZERO }) : nao('Não está em caução.');
		case 'perdido_marcar':
			if (t.perdido) return nao(`Já está como perdido desde ${br(t.perdido)}.`);
			return ok({ INADIMPLENCIA: dados.data, OBS_PERDIDO: dados.motivo, CAUCAO: ZERO, CARTORIO: ZERO }, { cartorio: t.cartorio ? 'saida' : null, encerra: encerrar(t, 'perdido') });
		case 'perdido_estornar':
			return t.perdido ? ok({ INADIMPLENCIA: ZERO, OBS_PERDIDO: null }) : nao('Não está como perdido.');
		default: return nao('Ação inválida.');
	}
}

const tabelaCartorio = () => `${b.FIN()}.ct_receb_cartorio`;
/** Base antiga sem a tabela: a situação do título é gravada do mesmo jeito. */
const semTabela = (erro) => {
	const e = (erro && (erro.original || erro.parent)) || erro || {};
	if (e.code === 'ER_NO_SUCH_TABLE' || e.errno === 1146) return 0;
	throw erro;
};

/** Entrada no cartório: a linha do título é reaberta ou criada (a cobrança automática lê as sem saída). */
async function entradaCartorio(transaction, codigo, data) {
	try {
		const [l] = await b.consultar(`SELECT MAX(ID) AS id FROM ${tabelaCartorio()} WHERE CT_RECEB_ID = :codigo`, { codigo }, transaction);
		if (l && l.id) {
			await b.executar(`UPDATE ${tabelaCartorio()} SET DATA_ENTRADA_CARTORIO = :data, DATA_SAIDA_CARTORIO = NULL, DATA_ULTIMA_COBRANCA = NULL WHERE ID = :id`, { data, id: l.id }, transaction);
		} else {
			await b.executar(`INSERT INTO ${tabelaCartorio()} (CT_RECEB_ID, DATA_ENTRADA_CARTORIO) VALUES (:codigo, :data)`, { codigo, data }, transaction);
		}
	} catch (erro) { semTabela(erro); }
}

/** Saída do cartório: fecha as linhas abertas do título (nada quando não há). */
async function saidaCartorio(transaction, codigo) {
	const { data, hora } = b.agora();
	try {
		await b.executar(`UPDATE ${tabelaCartorio()} SET DATA_SAIDA_CARTORIO = :agora WHERE CT_RECEB_ID = :codigo AND DATA_SAIDA_CARTORIO IS NULL`, { agora: `${data} ${hora}`, codigo }, transaction);
	} catch (erro) { semTabela(erro); }
}

/** Grava o resultado de avaliar() no título, dentro da transação. */
async function gravar(transaction, tipo, codigo, r, data) {
	const colunas = Object.keys(r.sets);
	await b.executar(`UPDATE ${b.FIN()}.${tipo === 'R' ? 'ct_receb' : 'ct_pagar'} SET ${colunas.map((c) => `${c} = :${c}`).join(', ')} WHERE CODIGO = :codigo`, { ...r.sets, codigo }, transaction);
	if (r.cartorio === 'entrada') await entradaCartorio(transaction, codigo, data);
	if (r.cartorio === 'saida') await saidaCartorio(transaction, codigo);
}

module.exports = {
	ACOES, PERMISSOES, LIMITE, LIMITE_MOTIVO, aviso, emProtesto, sqlEmProtesto, lerDados, avaliar, entradaCartorio, saidaCartorio, gravar,
};
