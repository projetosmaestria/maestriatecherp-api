const { b, T, ErroCobranca, texto, digitos, n, cortar, semAcento, semTabela, semColuna } = require('./comum');

/*
 * Rateio de crédito no banco (chamado 52427): o banco divide o valor pago do boleto entre a conta da empresa (a do
 * convênio, "conta principal") e as contas de até 5 fornecedores, por percentual. Hoje só o Sicoob
 * (capacidades.rateio): API v3 (rateioCreditos no POST /boletos) e CNAB 240 (segmento Y-50).
 *
 *   Configuração   cobranca_convenio.RATEIO = 'S' + tipo_recebimento_rateio (fornecedor + percentual). A soma dos
 *                  fornecedores fica abaixo de 100% e a empresa recebe o restante: o total enviado fecha em 100%.
 *   Envio          paraBoleto() monta o rateio com os dados bancários de agora (cadastro do fornecedor); o que foi
 *                  enviado fica em cobranca_titulo_rateio (gravarDoBoleto): mudar o tipo não muda boleto já enviado.
 *   Liquidação     lancarPagamentos(): o título é baixado pelo total na conta do convênio e, para cada fornecedor, um
 *                  título a pagar já baixado (débito na mesma conta), como o LancarSplit do desktop — o saldo da conta
 *                  fica igual ao extrato, que só recebe a parte da empresa.
 *   Estorno        o título a receber não é estornado com os pagamentos do rateio baixados (ver baixa/receber.js).
 *
 * O banco calcula sobre o valor cobrado (com juros e multa): não há outra forma de cálculo no Sicoob.
 */

const MAX_DESTINATARIOS = 5;
const TR = () => `${b.FIN()}.tipo_recebimento_rateio`;
const TB = () => `${b.FIN()}.cobranca_titulo_rateio`;
const FORN = () => `${b.PUB()}.cad_forn`;
const r3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const pct = (v) => r3(v).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 3 });

/** '0718' / '3512-2' → { numero, dv }. */
function agencia(v) {
	const [numero, dv] = texto(v).split('-');
	return { numero: digitos(numero), dv: digitos(dv).slice(0, 1) || texto(dv).slice(0, 1).toUpperCase() };
}

/** '95000-1' / '20.623-7' → { numero: '95000', dv: '1' }; só dígitos ('950001') → o último é o DV. */
function conta(v) {
	const t = texto(v);
	if (t.includes('-')) {
		const i = t.lastIndexOf('-');
		return { numero: digitos(t.slice(0, i)), dv: texto(t.slice(i + 1)).replace(/[^0-9Xx]/g, '').slice(0, 1).toUpperCase() };
	}
	const d = digitos(t);
	return { numero: d.slice(0, -1), dv: d.slice(-1) };
}

/** Dados bancários do fornecedor para o rateio + o que falta para o banco aceitar. */
function destinoDoFornecedor(f) {
	const ag = agencia(f.AGENCIA);
	const ct = conta(f.CONTA);
	const banco = digitos(String(f.BANCO || '').split('-')[0]).slice(0, 3);
	const documento = digitos(f.CNPJ);
	const titular = texto(f.NOME_TITULAR_CONTA) || texto(f.RAZAO_SOCIAL);
	const nome = texto(f.NOME_FANTASIA) || texto(f.RAZAO_SOCIAL);
	const faltas = [];
	if (!/^\d{3}$/.test(banco) || banco === '000') faltas.push('banco');
	if (!ag.numero || !Number(ag.numero)) faltas.push('agência');
	if (!ct.numero || !Number(ct.numero) || !ct.dv) faltas.push('conta com o dígito');
	if (![11, 14].includes(documento.length)) faltas.push('CPF/CNPJ');
	if (!titular) faltas.push('titular da conta');
	if (!(n(f.PLANO) > 0)) faltas.push('plano financeiro do split');
	return {
		fornecedor: n(f.CODIGO), nome, banco, agencia: ag.numero.slice(-5), agenciaDv: ag.dv, conta: ct.numero.slice(-12), contaDv: ct.dv,
		titular: cortar(semAcento(titular), 50), documento: documento.slice(0, 14), faltas,
	};
}

const SELECT_FORNECEDOR = () => `SELECT F.CODIGO, TRIM(F.RAZAO_SOCIAL) AS RAZAO_SOCIAL, TRIM(F.NOME_FANTASIA) AS NOME_FANTASIA, F.CNPJ, F.BANCO, F.AGENCIA, F.CONTA,
	F.NOME_TITULAR_CONTA, IFNULL(F.ATIVO, 'S') AS ATIVO, IFNULL(F.PLANO_FINANCEIRO_SPLIT_ID, 0) AS PLANO, IFNULL(F.CENTRO_CUSTO_SPLIT_ID, 0) AS CENTRO,
	IFNULL(F.TIPO_PAGAMENTO_SPLIT_ID, 0) AS TIPO_PAGAMENTO, IFNULL(F.PROJETOATIVIDADE_CT_RECEB_SPLIT, 'N') AS PROJETO_DO_TITULO,
	IFNULL(F.PROJETO_SPLIT_ID, 0) AS PROJETO, IFNULL(F.ATIVIDADE_SPLIT_ID, 0) AS ATIVIDADE FROM ${FORN()} F`;

/** Destinatários configurados no tipo (com os dados bancários de agora). [] sem o script aplicado. */
async function destinatarios(tipo, t = null) {
	let linhas;
	try {
		linhas = await b.consultar(`SELECT R.FORNECEDOR_ID AS fornecedor, R.PERCENTUAL AS percentual FROM ${TR()} R WHERE R.TIPO_RECEBIMENTO_ID = :tipo ORDER BY R.ORDEM, R.ID`, { tipo: n(tipo) }, t);
	} catch (e) {
		if (semTabela(e)) return [];
		throw e;
	}
	if (!linhas.length) return [];
	const forn = await b.consultar(`${SELECT_FORNECEDOR()} WHERE F.CODIGO IN (:lista)`, { lista: linhas.map((l) => n(l.fornecedor)) }, t);
	const porCodigo = new Map(forn.map((f) => [n(f.CODIGO), f]));
	return linhas.map((l) => {
		const f = porCodigo.get(n(l.fornecedor));
		if (!f) return { fornecedor: n(l.fornecedor), nome: `Fornecedor ${l.fornecedor} (não encontrado)`, percentual: r3(l.percentual), faltas: ['cadastro do fornecedor'], ativo: false };
		return { ...destinoDoFornecedor(f), percentual: r3(l.percentual), ativo: texto(f.ATIVO).toUpperCase() !== 'N' };
	});
}

/** Texto do rateio para a auditoria ("Fornecedor 12 - Nome: 10%; ..."). */
function paraLog(c) {
	if (!c || c.rateio !== 'S') return 'Não';
	const lista = (c.rateio_destinatarios || []).map((d) => `${d.fornecedor} - ${d.nome}: ${pct(d.percentual)}%`);
	return `Sim (${lista.join('; ')}${lista.length ? '; ' : ''}empresa: ${pct(100 - (c.rateio_destinatarios || []).reduce((s, d) => s + d.percentual, 0))}%)`;
}

/**
 * Confere e grava a configuração na transaction do convênio. dados.rateio = { ativo: 'S'|'N', destinatarios: [{ fornecedor, percentual }] }.
 * Devolve a lista de problemas (o convênio junta com os dele e responde 422).
 */
async function conferir(t, { perfil, ativo, lista }) {
	const erros = [];
	if (ativo !== 'S') return erros;
	if (perfil && !(perfil.capacidades && perfil.capacidades.rateio)) erros.push(`O ${perfil.nome} não tem rateio de crédito no MaestriaTech (hoje só o Sicoob).`);
	if (!lista.length) erros.push('Informe ao menos um fornecedor no rateio no banco (ou desligue o rateio).');
	if (lista.length > MAX_DESTINATARIOS) erros.push(`O rateio no banco aceita até ${MAX_DESTINATARIOS} fornecedores.`);
	const vistos = new Set();
	for (const d of lista) {
		if (!d.fornecedor) { erros.push('Escolha o fornecedor de cada linha do rateio.'); continue; }
		if (vistos.has(d.fornecedor)) erros.push(`O fornecedor ${d.fornecedor} está repetido no rateio.`);
		vistos.add(d.fornecedor);
		if (!(d.percentual > 0) || d.percentual >= 100) erros.push(`O percentual do fornecedor ${d.fornecedor} deve ser maior que 0 e menor que 100.`);
	}
	const soma = r3(lista.reduce((s, d) => s + d.percentual, 0));
	if (soma >= 100) erros.push(`A soma dos fornecedores (${pct(soma)}%) precisa ficar abaixo de 100%: a conta da empresa recebe o restante.`);
	if (lista.length && lista.length <= MAX_DESTINATARIOS && lista.every((d) => d.fornecedor > 0)) {
		const forn = await b.consultar(`${SELECT_FORNECEDOR()} WHERE F.CODIGO IN (:lista)`, { lista: lista.map((d) => d.fornecedor) }, t);
		const porCodigo = new Map(forn.map((f) => [n(f.CODIGO), f]));
		for (const d of lista) {
			const f = porCodigo.get(d.fornecedor);
			if (!f) { erros.push(`Fornecedor ${d.fornecedor} não encontrado.`); continue; }
			const destino = destinoDoFornecedor(f);
			const nome = `${d.fornecedor} - ${destino.nome}`;
			if (texto(f.ATIVO).toUpperCase() === 'N') erros.push(`O fornecedor ${nome} está inativo.`);
			if (destino.faltas.length) erros.push(`Fornecedor ${nome}: informe ${destino.faltas.join(', ')} no cadastro do fornecedor (Dados bancários e Split).`);
		}
	}
	return erros;
}

/** Lista recebida da tela → [{ fornecedor, percentual }]. */
function doCorpo(rateio) {
	const lista = Array.isArray(rateio && rateio.destinatarios) ? rateio.destinatarios : [];
	return lista.map((d) => ({ fornecedor: n(d && d.fornecedor), percentual: r3(String(d && d.percentual !== undefined ? d.percentual : '').replace(',', '.')) }));
}

async function gravar(t, tipo, lista, usuario) {
	await b.executar(`DELETE FROM ${TR()} WHERE TIPO_RECEBIMENTO_ID = :tipo`, { tipo: n(tipo) }, t);
	let ordem = 0;
	// Com o rateio desligado a lista fica guardada para ligar depois (só as linhas com fornecedor)
	for (const d of lista.filter((x) => x.fornecedor > 0).slice(0, MAX_DESTINATARIOS)) {
		ordem += 1;
		await b.inserir(`INSERT INTO ${TR()} (TIPO_RECEBIMENTO_ID, FORNECEDOR_ID, PERCENTUAL, ORDEM, CRIADO_EM, CRIADO_POR) VALUES (:tipo, :f, :p, :o, NOW(), :u)`,
			{ tipo: n(tipo), f: d.fornecedor, p: d.percentual, o: ordem, u: n(usuario) }, t);
	}
}

/**
 * Rateio do boleto de agora, ou null quando o convênio não usa. Lança 422 (sem nova tentativa) se faltar dado bancário:
 * o boleto não vai ao banco sem a divisão configurada.
 * conv: convênio (convenio.montar/ler). empresa: { nome, cnpj } da filial do tipo.
 */
async function paraBoleto(t, conv, empresa) {
	if (!conv || conv.rateio !== 'S') return null;
	const lista = await destinatarios(conv.tipo, t);
	const erros = [];
	if (!lista.length) erros.push('o rateio no banco está ligado sem fornecedores');
	for (const d of lista) {
		if (!d.ativo) erros.push(`o fornecedor ${d.fornecedor} do rateio está inativo ou não existe`);
		else if (d.faltas.length) erros.push(`o fornecedor ${d.fornecedor} - ${d.nome} do rateio está sem ${d.faltas.join(', ')}`);
	}
	const soma = r3(lista.reduce((s, d) => s + d.percentual, 0));
	if (soma >= 100) erros.push('a soma do rateio passa de 100%');
	if (erros.length) {
		throw new ErroCobranca(422, `Rateio no banco do tipo de recebimento ${conv.tipo}: ${erros.join('; ')}. Corrija em Tipos de pagamento/recebimento > Cobrança registrada.`, { erros, transitorio: false });
	}
	const ag = agencia(conv.conta && conv.conta.agencia);
	// Conta da conta movimento do convênio (número + DV), a mesma que o CNAB usa; sem ela, a do contrato (dígitos com o DV)
	const ct = conta((conv.conta && conv.conta.numero) || conv.conta_corrente);
	return {
		principal: {
			principal: true, fornecedor: 0, percentual: r3(100 - soma), banco: conv.banco, agencia: ag.numero.slice(-5), agenciaDv: ag.dv,
			conta: ct.numero, contaDv: ct.dv,
			titular: cortar(semAcento(empresa && empresa.nome), 50), documento: digitos(empresa && empresa.cnpj).slice(0, 14),
		},
		destinatarios: lista.map((d) => ({ principal: false, fornecedor: d.fornecedor, percentual: d.percentual, banco: d.banco, agencia: d.agencia, agenciaDv: d.agenciaDv, conta: d.conta, contaDv: d.contaDv, titular: d.titular, documento: d.documento })),
	};
}

/** Guarda o rateio enviado com o boleto (substitui o de um envio anterior do mesmo boleto). */
async function gravarDoBoleto(t, boletoId, rateio) {
	if (!rateio) return;
	await b.executar(`DELETE FROM ${TB()} WHERE COBRANCA_TITULO_ID = :id AND CONTA_PAGAR_ID = 0`, { id: n(boletoId) }, t);
	const linhas = [rateio.principal, ...rateio.destinatarios];
	let parcela = 0;
	for (const d of linhas) {
		parcela += 1;
		await b.inserir(`INSERT INTO ${TB()} (COBRANCA_TITULO_ID, PARCELA, PRINCIPAL, FORNECEDOR_ID, PERCENTUAL, BANCO, AGENCIA, AGENCIA_DV, CONTA, CONTA_DV, TITULAR, DOCUMENTO, CRIADO_EM)
			VALUES (:id, :p, :pr, :f, :pc, :bc, :ag, :agdv, :ct, :ctdv, :ti, :doc, NOW())`, {
			id: n(boletoId), p: parcela, pr: d.principal ? 'S' : 'N', f: n(d.fornecedor), pc: d.percentual, bc: texto(d.banco).slice(0, 3),
			ag: texto(d.agencia).slice(0, 5), agdv: texto(d.agenciaDv).slice(0, 1), ct: texto(d.conta).slice(0, 12), ctdv: texto(d.contaDv).slice(0, 1),
			ti: texto(d.titular).slice(0, 50), doc: texto(d.documento).slice(0, 14),
		}, t);
	}
}

/** Rateio enviado com o boleto ([] quando não teve). */
async function doBoleto(t, boletoId) {
	try {
		return await b.consultar(`SELECT * FROM ${TB()} WHERE COBRANCA_TITULO_ID = :id ORDER BY PARCELA`, { id: n(boletoId) }, t);
	} catch (e) {
		if (semTabela(e)) return [];
		throw e;
	}
}

/**
 * Liquidação de boleto com rateio: um título a pagar já baixado para cada fornecedor, com débito na conta do convênio
 * (o banco já transferiu essa parte). Valor = valor pago × percentual (arredondado em centavos); a empresa fica com o
 * restante. Plano, centro, tipo de pagamento e projeto/atividade vêm do "Split" do cadastro do fornecedor.
 * Devolve o texto para a mensagem do evento.
 */
async function lancarPagamentos(t, { conv, boleto, titulo, valorPago, data, baixa }) {
	if (!boleto) return '';
	const linhas = (await doBoleto(t, boleto.ID)).filter((l) => texto(l.PRINCIPAL) !== 'S');
	if (!linhas.length) return '';
	const [tit] = await b.consultar(`SELECT TRIM(DOCUMENTO) AS doc, FILIAL AS filial, IFNULL(PARCELA, 0) AS parcela, IFNULL(ID_PROJETO, 0) AS projeto, IFNULL(ID_ATIVIDADE, 0) AS atividade
		FROM ${T.receber()} WHERE CODIGO = :c`, { c: n(titulo) }, t);
	const forn = await b.consultar(`${SELECT_FORNECEDOR()} WHERE F.CODIGO IN (:lista)`, { lista: linhas.map((l) => n(l.FORNECEDOR_ID)) }, t);
	const porCodigo = new Map(forn.map((f) => [n(f.CODIGO), f]));
	const feitos = [];
	const avisos = [];
	for (const l of linhas) {
		if (n(l.CONTA_PAGAR_ID) > 0) continue; // já lançado (evento reprocessado)
		const valor = r2(n(valorPago) * n(l.PERCENTUAL) / 100);
		if (!(valor > 0)) continue;
		const f = porCodigo.get(n(l.FORNECEDOR_ID)) || {};
		const doTitulo = texto(f.PROJETO_DO_TITULO).toUpperCase() === 'S';
		const documento = `RAT ${tit && tit.doc ? tit.doc : titulo}`.slice(0, 30);
		const codigo = await b.comTravaCodBaixa(() => baixa.gerarPagamentoBaixado(t, [], {
			data, valor, plano: n(f.PLANO), centro: n(f.CENTRO), filial: n(tit && tit.filial) || conv.filial, fornecedor: n(l.FORNECEDOR_ID),
			conta: conv.conta.codigo, tipoPagamento: n(f.TIPO_PAGAMENTO) || conv.tipo, documento,
			projeto: doTitulo ? n(tit && tit.projeto) : n(f.PROJETO), atividade: doTitulo ? n(tit && tit.atividade) : n(f.ATIVIDADE), parcela: n(tit && tit.parcela),
			historico: `Rateio no banco do boleto ${boleto.NOSSO_NUMERO_TEXTO || boleto.NOSSO_NUMERO} (título ${tit && tit.doc ? tit.doc : titulo}): ${pct(l.PERCENTUAL)}% para ${l.TITULAR}`,
			conciliar: false,
		}));
		// Ligação com o título a receber, como o split do desktop (estorno bloqueado enquanto estiver baixado)
		await b.executar(`UPDATE ${b.FIN()}.ct_pagar SET CONTA_RECEBER_SPLIT_ID = :r WHERE CODIGO = :c`, { r: n(titulo), c: codigo }, t)
			.catch((e) => (semColuna(e) ? null : Promise.reject(e)));
		await b.executar(`UPDATE ${TB()} SET CONTA_PAGAR_ID = :c WHERE ID = :id`, { c: codigo, id: l.ID }, t);
		if (!(n(f.PLANO) > 0)) avisos.push(`fornecedor ${l.FORNECEDOR_ID} sem plano financeiro do split`);
		feitos.push(`R$ ${b.moeda(valor)} para ${l.TITULAR}`);
	}
	if (!feitos.length) return '';
	return ` Rateio no banco: ${feitos.join('; ')} (títulos a pagar já baixados).${avisos.length ? ` Atenção: ${avisos.join('; ')}.` : ''}`;
}

/** Títulos a pagar do rateio (baixados) dos títulos a receber: bloqueiam o estorno, como o split do desktop. */
async function pagamentosBaixados(t, codigosReceber) {
	if (!codigosReceber.length) return [];
	try {
		return await b.consultar(`SELECT CODIGO AS codigo, TRIM(DOCUMENTO) AS documento, VALOR_PAGO AS valor, CONTA_RECEBER_SPLIT_ID AS receber FROM ${b.FIN()}.ct_pagar
			WHERE CONTA_RECEBER_SPLIT_ID IN (:lista) AND IFNULL(VALOR_PAGO, 0) > 0`, { lista: codigosReceber.map(n) }, t);
	} catch (e) {
		if (semColuna(e)) return [];
		throw e;
	}
}

/** Títulos a receber cujo boleto foi enviado com rateio (aviso na baixa manual). */
async function titulosComRateio(t, codigosReceber) {
	if (!codigosReceber.length) return new Set();
	try {
		const l = await b.consultar(`SELECT DISTINCT X.CONTA_RECEBER_ID AS c FROM ${T.titulo()} X JOIN ${TB()} R ON R.COBRANCA_TITULO_ID = X.ID
			WHERE X.CONTA_RECEBER_ID IN (:lista) AND X.SITUACAO IN ('PENDENTE', 'ENVIADO', 'REGISTRADO', 'LIQUIDADO')`, { lista: codigosReceber.map(n) }, t);
		return new Set(l.map((x) => n(x.c)));
	} catch (e) {
		if (semTabela(e)) return new Set();
		throw e;
	}
}

module.exports = {
	MAX_DESTINATARIOS, destinatarios, conferir, doCorpo, gravar, paraBoleto, gravarDoBoleto, doBoleto, lancarPagamentos, pagamentosBaixados,
	titulosComRateio, paraLog, agencia, conta,
};
