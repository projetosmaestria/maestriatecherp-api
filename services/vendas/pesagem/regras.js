const t = require('./tabelas');

/*
 * Regras puras da Pesagem (sem banco): filtros da consulta, leitura dos campos, o plano de cada pesagem (que peso vai
 * em PESO_1/PESO_2, datas, horas e situação) e o cálculo do peso líquido, como o gravaPesagem do desktop.
 *
 * Como o desktop grava (cad_pesagem):
 * - PESO_1 é o peso da entrada e PESO_2 o da saída; PESO = PESO_1 - PESO_2 - PESO_TARA_DESCONTO (negativo quando o
 *   veículo sai mais pesado: a tela e o ticket mostram o valor absoluto);
 * - DIFERENCA_PESO = |PESO| - PESO_NOTA, só com peso da nota;
 * - ENTRADA/SAIDA ficam em aberto até a outra pesagem (ENTRADA_SAIDA = finalizada); TARA grava o peso do veículo
 *   vazio e também atualiza a tara do veículo (cad_veic.PESO_TARA);
 * - com o parâmetro "tara na entrada", a entrada com tara informada já fica finalizada (PESO_2 = a tara);
 * - veículo com tara pesada hoje: a pesagem nova é a saída, com a tara como peso de entrada.
 *
 * Diferenças do desktop (erros corrigidos):
 * - a saída com a tara de hoje fica com a data e a hora da tara como entrada (o desktop gravava 0000-00-00 e a
 *   pesagem sumia da consulta por data);
 * - a tara sem balança configurada grava o peso digitado (o desktop gravava 0 na pesagem);
 * - na entrada finalizada pela tara informada, o tipo do peso 1 é o da pesagem e o 2 é manual (o desktop invertia);
 * - peso zero não é aceito e a diferença sem peso da nota volta a 0 (o desktop deixava a anterior).
 */

const DATA_ZERO = '0000-00-00';
const HORA_ZERO = '0';
const p2 = (n) => String(n).padStart(2, '0');
const texto = (v, max) => String(v ?? '').trim().slice(0, max);
const inteiro = (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const r3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const dataIso = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? String(v) : '');
const horaValida = (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')) ? String(v) : '');

/** Placa como o desktop grava (máscara AAA-9A99); vazia quando não informada. */
function placa(v) {
	const s = String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
	if (!s) return '';
	return s.length === 7 ? `${s.slice(0, 3)}-${s.slice(3)}` : s.slice(0, t.TAMANHOS.placa);
}

/** Data de hoje menos `dias`, no fuso do servidor. */
function diasAtras(hoje, dias) {
	const d = new Date(`${hoje}T12:00:00`);
	d.setDate(d.getDate() - dias);
	return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

// ---------------------------------------------------------------- consulta

const ORDENACOES = {
	codigo: 'p.ID', entrada: 'p.DATA_PESAGEM_ENT', saida: 'p.DATA_PESAGEM_SAI', placa: 'p.PLACA_VEICULO', situacao: 'p.ENTRADASAIDA',
	peso: 'ABS(p.PESO)', cliente: 'cliente_nome', produto: 'produto_nome', contato: 'contato_nome', operador: 'operador_nome', fornecedor: 'fornecedor_nome',
	transportadora: 'transportadora_nome', numero_nf: 'numero_nf', nota: 'p.NOTA', peso_1: 'p.PESO_1', peso_2: 'p.PESO_2', diferenca: 'p.DIFERENCA_PESO', peso_nota: 'p.PESO_NOTA',
	tara_desconto: 'tara_desconto', valor_ticket: 'valor_ticket', temperatura: 'p.TEMPERATURA', cavalo: 'p.PLACA_CAVALO', revisao: 'p.REVISAO', traco: 'p.TRACO',
};

/** Filtros da lista e do relatório (o desktop: placa, período de entrada e situação; o relatório: saída, operador, produto e origem/destino). */
function normalizarFiltros(q = {}, hoje) {
	const termos = String(q.texto || '').trim().toUpperCase().split(/\s+/).filter(Boolean).slice(0, t.TERMOS_BUSCA);
	const pedidas = String(q.situacoes || '').split(',').map((s) => s.trim().toUpperCase()).filter((s) => t.SITUACOES[s]);
	const semPeriodo = q.sem_periodo === 'S';
	let ordem = { campo: 'codigo', direcao: 'desc' };
	try {
		const o = typeof q.ordem === 'string' && q.ordem.startsWith('[') ? JSON.parse(q.ordem)[0] : null;
		if (o && ORDENACOES[o.campo]) ordem = { campo: o.campo, direcao: o.ordem === 'asc' ? 'asc' : 'desc' };
	} catch (e) { /* ordem inválida: a do desktop (código) */ }
	const limit = Number(q.limit) === -1 ? -1 : Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 500);
	return {
		termos,
		de: semPeriodo ? '' : (dataIso(q.de) || (q.de === undefined && q.ate === undefined ? diasAtras(hoje, t.DIAS_PERIODO) : '')),
		ate: semPeriodo ? '' : dataIso(q.ate),
		saidaDe: dataIso(q.saida_de), saidaAte: dataIso(q.saida_ate),
		situacoes: pedidas.length ? [...new Set(pedidas)] : Object.keys(t.SITUACOES),
		operador: inteiro(q.operador), produto: inteiro(q.produto), cliente: inteiro(q.cliente), contato: inteiro(q.contato),
		// O período não esconde a pesagem em aberto (o caminhão ainda está no pátio), a não ser no relatório
		abertasSempre: q.abertas_sempre !== 'N',
		ordem, offset: Math.max(parseInt(q.offset, 10) || 0, 0), limit,
	};
}

/** WHERE da consulta (alias p = cad_pesagem). */
function condicoes(f) {
	const partes = ['p.ID > 0'];
	const params = {};
	f.termos.forEach((termo, i) => {
		partes.push(`(p.PLACA_VEICULO LIKE :t${i} OR p.PLACA_CAVALO LIKE :t${i}${/^\d+$/.test(termo) ? ` OR p.ID = :n${i}` : ''})`);
		params[`t${i}`] = `%${termo}%`;
		if (/^\d+$/.test(termo)) params[`n${i}`] = Number(termo);
	});
	const periodo = [];
	if (f.de) { periodo.push('p.DATA_PESAGEM_ENT >= :de'); params.de = f.de; }
	if (f.ate) { periodo.push('p.DATA_PESAGEM_ENT <= :ate'); params.ate = f.ate; }
	if (periodo.length) {
		partes.push(f.abertasSempre ? `((${periodo.join(' AND ')}) OR p.ENTRADASAIDA IN ('ENTRADA', 'SAIDA'))` : `(${periodo.join(' AND ')})`);
	}
	if (f.saidaDe) { partes.push('p.DATA_PESAGEM_SAI >= :saidaDe'); params.saidaDe = f.saidaDe; }
	if (f.saidaAte) { partes.push("p.DATA_PESAGEM_SAI <= :saidaAte AND p.DATA_PESAGEM_SAI <> '0000-00-00'"); params.saidaAte = f.saidaAte; }
	if (f.situacoes.length < Object.keys(t.SITUACOES).length) { partes.push('p.ENTRADASAIDA IN (:situacoes)'); params.situacoes = f.situacoes; }
	if (f.operador) { partes.push('p.USUARIO_ID = :operador'); params.operador = f.operador; }
	if (f.produto) { partes.push('p.PRODUTO_ID = :produto'); params.produto = f.produto; }
	if (f.cliente) { partes.push('p.CLIENTE_ID = :cliente'); params.cliente = f.cliente; }
	if (f.contato) { partes.push('p.CLIENTE_CONTATO_ID = :contato'); params.contato = f.contato; }
	return { where: partes.join(' AND '), params };
}

const ordenacao = (f) => {
	const dir = f.ordem.direcao === 'asc' ? 'ASC' : 'DESC';
	return `${ORDENACOES[f.ordem.campo]} ${dir}${f.ordem.campo === 'codigo' ? '' : `, p.ID ${dir}`}`;
};

// ---------------------------------------------------------------- gravação

/**
 * Campos da pesagem vindos da tela, já limpos. Não confere os cadastros (isso fica com a gravação) nem os
 * obrigatórios dos parâmetros (`conferirObrigatorios`).
 */
function lerCampos(body = {}) {
	const numero = (v) => (v === '' || v === null || v === undefined ? 0 : Number(String(v).replace(',', '.')));
	const c = {
		operador: inteiro(body.operador),
		veiculo: inteiro(body.veiculo), placa: placa(body.placa),
		cavalo: inteiro(body.cavalo), placa_cavalo: placa(body.placa_cavalo),
		motorista: inteiro(body.motorista), motorista_nome: texto(body.motorista_nome, t.TAMANHOS.motorista_nome).toUpperCase(),
		cliente: inteiro(body.cliente), contato: inteiro(body.contato),
		transportadora: inteiro(body.transportadora), fornecedor: inteiro(body.fornecedor), produto: inteiro(body.produto),
		nota: texto(body.nota, t.TAMANHOS.nota), revisao: texto(body.revisao, t.TAMANHOS.revisao).toUpperCase(), traco: texto(body.traco, t.TAMANHOS.traco).toUpperCase(),
		peso_nota: numero(body.peso_nota), tara_desconto: numero(body.tara_desconto), valor_ticket: numero(body.valor_ticket), temperatura: numero(body.temperatura),
		observacao: String(body.observacao ?? '').trim().slice(0, t.TAMANHOS.observacao),
		empresa: inteiro(body.empresa),
	};
	const erros = [];
	for (const [k, rotulo] of [['peso_nota', 'O peso da nota'], ['tara_desconto', 'A tara/desconto'], ['valor_ticket', 'O valor do ticket']]) {
		if (!Number.isFinite(c[k]) || c[k] < 0 || c[k] > t.PESO_MAXIMO) erros.push(`${rotulo} precisa ser um número entre 0 e ${t.PESO_MAXIMO.toLocaleString('pt-BR')}.`);
	}
	if (!Number.isFinite(c.temperatura) || Math.abs(c.temperatura) > 999) erros.push('A temperatura precisa ser um número entre -999 e 999.');
	c.peso_nota = r3(c.peso_nota);
	c.tara_desconto = r2(c.tara_desconto);
	c.valor_ticket = r2(c.valor_ticket);
	c.temperatura = r3(c.temperatura);
	if (c.motorista) c.motorista_nome = '';
	if (!c.cliente) c.contato = 0;
	if (!c.veiculo && !c.placa) c.veiculo = 0;
	if (!c.cavalo && !c.placa_cavalo) c.cavalo = 0;
	return { campos: c, erros };
}

/** Obrigatórios dos parâmetros (CamposObrigatorios do desktop). */
function conferirObrigatorios(c, obrigatorios) {
	const faltam = [];
	if (obrigatorios.placa && !c.placa) faltam.push('Informe um veículo.');
	if (obrigatorios.motorista && !c.motorista) faltam.push('Informe um motorista.');
	if (obrigatorios.produto && !c.produto) faltam.push('Informe um produto.');
	if (obrigatorios.cliente && !c.cliente) faltam.push('Informe um cliente.');
	return faltam;
}

/** Peso lido/digitado e a forma (AUTOMATICO só quando há balança configurada; MANUAL exige a 203.02 com balança). */
function lerPeso(body, { balanca, podeManual }) {
	const peso = r3(Number(String(body.peso ?? '').replace(',', '.')));
	const tipo = String(body.tipo_peso || '').toUpperCase() === 'AUTOMATICO' ? 'AUTOMATICO' : 'MANUAL';
	if (!(peso > 0) || peso > t.PESO_MAXIMO) return { erro: 'Informe o peso (maior que zero).' };
	if (tipo === 'AUTOMATICO' && !balanca) return { erro: 'Não há balança configurada nos parâmetros: a pesagem é manual.' };
	if (tipo === 'MANUAL' && balanca && !podeManual) return { erro: 'manual' };
	return { peso, tipo };
}

/** Próxima pesagem de um registro: ENTRADA em aberto pesa a saída, SAIDA pesa a entrada, TARA pesa a tara de novo; finalizada não pesa. */
const proximaEtapa = (situacao) => ({ ENTRADA: 'SAIDA', SAIDA: 'ENTRADA', TARA: 'TARA' }[situacao] || null);

/**
 * O que gravar nas colunas de peso/data/situação. `atual` = registro existente (ou null para nova), `etapa` = a
 * escolhida na nova (ENTRADA|SAIDA|TARA), `pesagem` = { peso, tipo } (null na finalizada), `agora` = { data, hora },
 * `taraHoje` = tara do veículo pesada hoje { peso, tipo, data, hora } (só na nova), `taraNaEntrada` = parâmetro,
 * `datas` = datas/horas digitadas na finalizada (só com a 203.03).
 */
function planejar({ atual, etapa, pesagem, agora, taraHoje = null, taraNaEntrada = false, taraDesconto = 0, datas = null }) {
	const hora = String(agora.hora).slice(0, 5);
	if (atual) {
		const base = {
			peso_1: r3(atual.peso_1), peso_2: r3(atual.peso_2), tipo_peso_1: atual.tipo_peso_1, tipo_peso_2: atual.tipo_peso_2,
			data_ent: atual.data_ent || DATA_ZERO, hora_ent: atual.hora_ent || HORA_ZERO, data_sai: atual.data_sai || DATA_ZERO, hora_sai: atual.hora_sai || HORA_ZERO,
			situacao: atual.situacao, tara_desconto: taraDesconto, tara_veiculo: false,
		};
		switch (atual.situacao) {
			case 'ENTRADA':
				return { ...base, peso_2: pesagem.peso, tipo_peso_2: pesagem.tipo, data_sai: agora.data, hora_sai: hora, situacao: 'ENTRADA_SAIDA' };
			case 'SAIDA':
				return { ...base, peso_1: pesagem.peso, tipo_peso_1: pesagem.tipo, data_ent: agora.data, hora_ent: hora, situacao: 'ENTRADA_SAIDA' };
			case 'TARA':
				return { ...base, peso_1: pesagem.peso, tipo_peso_1: pesagem.tipo, data_ent: agora.data, hora_ent: hora, tara_veiculo: true };
			default:
				return datas ? { ...base, data_ent: datas.data_ent, hora_ent: datas.hora_ent, data_sai: datas.data_sai, hora_sai: datas.hora_sai } : base;
		}
	}
	const vazio = { peso_1: 0, peso_2: 0, tipo_peso_1: 'AUTOMATICO', tipo_peso_2: 'AUTOMATICO', data_ent: DATA_ZERO, hora_ent: HORA_ZERO, data_sai: DATA_ZERO, hora_sai: HORA_ZERO, tara_desconto: taraDesconto, tara_veiculo: false };
	if (etapa === 'TARA') return { ...vazio, peso_1: pesagem.peso, tipo_peso_1: pesagem.tipo, data_ent: agora.data, hora_ent: hora, situacao: 'TARA', tara_veiculo: true };
	if (etapa === 'SAIDA') {
		if (taraHoje) {
			return { ...vazio, peso_1: r3(taraHoje.peso), tipo_peso_1: taraHoje.tipo, data_ent: taraHoje.data, hora_ent: taraHoje.hora,
				peso_2: pesagem.peso, tipo_peso_2: pesagem.tipo, data_sai: agora.data, hora_sai: hora, situacao: 'ENTRADA_SAIDA', tara_de: taraHoje.id };
		}
		return { ...vazio, peso_2: pesagem.peso, tipo_peso_2: pesagem.tipo, data_sai: agora.data, hora_sai: hora, situacao: 'SAIDA' };
	}
	const entrada = { ...vazio, peso_1: pesagem.peso, tipo_peso_1: pesagem.tipo, data_ent: agora.data, hora_ent: hora, situacao: 'ENTRADA' };
	if (taraNaEntrada && taraDesconto > 0) return { ...entrada, peso_2: r3(taraDesconto), tipo_peso_2: 'MANUAL', tara_desconto: 0, situacao: 'ENTRADA_SAIDA' };
	return entrada;
}

/** Peso líquido e diferença para a nota (os dois UPDATE do fim do gravaPesagem). */
function calcular({ peso_1, peso_2, tara_desconto, peso_nota }) {
	const peso = r3((Number(peso_1) || 0) - (Number(peso_2) || 0) - (Number(tara_desconto) || 0));
	const diferenca = Number(peso_nota) > 0 ? r3(Math.abs(peso) - Number(peso_nota)) : 0;
	return { peso, diferenca };
}

/** Datas/horas digitadas na pesagem finalizada (com a 203.03). */
function lerDatas(body = {}) {
	const d = {
		data_ent: dataIso(body.data_ent), hora_ent: horaValida(body.hora_ent),
		data_sai: dataIso(body.data_sai), hora_sai: horaValida(body.hora_sai),
	};
	if (!d.data_ent || !d.hora_ent) return { erro: 'Informe a data e a hora da entrada (HH:MM).' };
	if (!d.data_sai !== !d.hora_sai) return { erro: 'Informe a data e a hora da saída (HH:MM), ou deixe as duas vazias.' };
	if (d.data_sai && `${d.data_sai} ${d.hora_sai}` < `${d.data_ent} ${d.hora_ent}`) return { erro: 'A saída não pode ser antes da entrada.' };
	return { datas: { ...d, data_sai: d.data_sai || DATA_ZERO, hora_sai: d.hora_sai || HORA_ZERO } };
}

module.exports = {
	DATA_ZERO, HORA_ZERO, ORDENACOES, placa, diasAtras, normalizarFiltros, condicoes, ordenacao, lerCampos, conferirObrigatorios,
	lerPeso, proximaEtapa, planejar, calcular, lerDatas,
};
