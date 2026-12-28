const b = require('../../financeiro/baixa/banco');

/*
 * Planilhas de emplacamento (Tagliari): funções puras. Leitura das colunas da planilha, conferência de cada linha e do
 * acompanhamento (situação, motivo, sub-região e observações). Quem lê e grava é consulta.js / gravacao.js / importacao.js.
 */

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const semAcento = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');
/** Nome comparável: sem acento, sinais, espaços repetidos e diferença entre maiúsculas e minúsculas. */
const chave = (v) => semAcento(v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const SITUACOES = { 0: 'Pendente', 1: 'Vendido', 2: 'Perdido' };
const PERDIDO = 2;
const MOTIVOS = ['Projeto/Portfólio', 'Cliente desconhecido', 'Não cotou/participou', 'Preço', 'Condição de pagamento', 'Produto usado', 'Outro - Descreva'];
const TAMANHO_MOTIVO = 50;
const TAMANHO_OBSERVACOES = 5000;

/*
 * Colunas da planilha: coluna da tabela, tamanho e os títulos aceitos (o modelo atual e os do arquivo que a tela antiga
 * exportava). "Estado" é o do endereço do proprietário; o do emplacamento é "UF". Um título repetido (o arquivo antigo tinha
 * dois "ESTADO") vale para o primeiro campo ainda sem coluna, na ordem desta lista.
 */
const COLUNAS = [
	{ campo: 'codigo_municipio', rotulo: 'Código do município (IBGE)', tipo: 'inteiro', titulos: ['Codigo Municipio', 'Código do município', 'IBGE'] },
	{ campo: 'mes_emplacamentos', rotulo: 'Mês', tipo: 'mes', obrigatorio: true, titulos: ['Mês', 'Mês Emplacamentos', 'Mês do emplacamento'] },
	{ campo: 'regiao', rotulo: 'Região', tamanho: 10, titulos: ['Região'] },
	{ campo: 'regiao_estado', rotulo: 'UF do emplacamento', tamanho: 2, titulos: ['UF', 'UF do emplacamento'] },
	{ campo: 'municipio', rotulo: 'Município', tamanho: 40, titulos: ['Municipio', 'Município do emplacamento'] },
	{ campo: 'fabricante', rotulo: 'Fabricante', tamanho: 60, titulos: ['Fabricante'] },
	{ campo: 'produto', rotulo: 'Produto', tamanho: 80, titulos: ['Produto', 'Subgrupo'] },
	{ campo: 'familia_produtos', rotulo: 'Família', tamanho: 80, titulos: ['família', 'Família de produtos'] },
	{ campo: 'tipo_veiculo', rotulo: 'Tipo de veículo', tamanho: 50, titulos: ['Tipo Veículo', 'Tipo de veículo'] },
	{ campo: 'chassi', rotulo: 'Chassi', tamanho: 20, obrigatorio: true, titulos: ['Chassi'] },
	{ campo: 'placa', rotulo: 'Placa', tamanho: 10, titulos: ['Placa'] },
	{ campo: 'quant', rotulo: 'Quantidade', tipo: 'inteiro', titulos: ['Quantidade', 'Quant', 'Qtde'] },
	{ campo: 'distribuidores', rotulo: 'Distribuidor', tamanho: 50, titulos: ['Distribuidor', 'Distribuidores'] },
	{ campo: 'marca_modelo', rotulo: 'Marca/Modelo', tamanho: 50, titulos: ['Modelo', 'Marca/Modelo'] },
	{ campo: 'documento', rotulo: 'CPF/CNPJ', tamanho: 50, titulos: ['Documento', 'CPF/CNPJ'] },
	{ campo: 'proprietario', rotulo: 'Proprietário', tamanho: 150, titulos: ['Proprietário'] },
	{ campo: 'atividade_economica', rotulo: 'Atividade econômica', tamanho: 500, titulos: ['Atividade', 'Atividade econômica'] },
	{ campo: 'endereco', rotulo: 'Endereço', tamanho: 1000, titulos: ['Endereço'] },
	{ campo: 'bairro', rotulo: 'Bairro', tamanho: 150, titulos: ['Bairro'] },
	{ campo: 'cidade', rotulo: 'Cidade', tamanho: 50, titulos: ['Cidade'] },
	{ campo: 'estado', rotulo: 'Estado do proprietário', tamanho: 2, titulos: ['Estado', 'Estado do proprietário'] },
	{ campo: 'cep', rotulo: 'CEP', tipo: 'cep', titulos: ['CEP'] },
	{ campo: 'tel_1', rotulo: 'Telefone 1', tamanho: 15, titulos: ['TEL-1', 'Telefone 1'] },
	{ campo: 'tel_2', rotulo: 'Telefone 2', tamanho: 15, titulos: ['TEL-2', 'Telefone 2'] },
	{ campo: 'tel_3', rotulo: 'Telefone 3', tamanho: 15, titulos: ['TEL-3', 'Telefone 3'] },
	{ campo: 'email_1', rotulo: 'E-mail 1', tamanho: 150, titulos: ['E-MAIL-1', 'EMAIL 1'] },
	{ campo: 'email_2', rotulo: 'E-mail 2', tamanho: 150, titulos: ['E-MAIL-2', 'EMAIL 2'] },
	{ campo: 'subregiao', rotulo: 'Sub-região', tipo: 'subregiao', titulos: ['SubRegião', 'Sub-região'] },
	{ campo: 'motivo_vendas_perdidas', rotulo: 'Motivo da venda perdida', tipo: 'motivo', titulos: ['Motivo Vendas Perdidas', 'Motivos Vendas Perdidas', 'Motivo'] },
	{ campo: 'observacoes', rotulo: 'Observações', tamanho: TAMANHO_OBSERVACOES, titulos: ['Observações'] },
	{ campo: 'situacao', rotulo: 'Situação', tipo: 'situacao', titulos: ['Situação'] },
];

/** Liga os títulos da planilha aos campos: { mapa: { campo: índice }, faltam: ['Chassi'], ignoradas: ['PJ/PF'] }. */
function mapearCabecalho(cabecalho) {
	const titulos = (Array.isArray(cabecalho) ? cabecalho : []).map(chave);
	const usados = new Set();
	const mapa = {};
	for (const c of COLUNAS) {
		const aceitos = c.titulos.map(chave);
		const i = titulos.findIndex((t, idx) => t && !usados.has(idx) && aceitos.includes(t));
		if (i >= 0) { mapa[c.campo] = i; usados.add(i); }
	}
	return {
		mapa,
		faltam: COLUNAS.filter((c) => c.obrigatorio && mapa[c.campo] === undefined).map((c) => c.rotulo),
		ignoradas: titulos.map((t, i) => (t && !usados.has(i) ? texto(cabecalho[i]) : '')).filter(Boolean),
	};
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
/**
 * Primeiro dia do mês do emplacamento ('AAAA-MM-01'), ou '' se não dá para entender. Aceita a data do Excel (número de
 * dias), AAAA-MM-DD, DD/MM/AAAA, MM/AAAA e "jun/24".
 */
function mesDe(v) {
	const t = texto(v);
	if (!t) return '';
	const montar = (ano, mes) => {
		const a = Number(ano) < 100 ? 2000 + Number(ano) : Number(ano);
		const m = Number(mes);
		return a >= 1990 && a <= 2100 && m >= 1 && m <= 12 ? `${a}-${String(m).padStart(2, '0')}-01` : '';
	};
	let m;
	if (/^\d{5}(\.\d+)?$/.test(t)) {
		const d = new Date((Math.floor(Number(t)) - 25569) * 86400000);
		return montar(d.getUTCFullYear(), d.getUTCMonth() + 1);
	}
	if ((m = t.match(/^(\d{4})-(\d{1,2})(-\d{1,2})?/))) return montar(m[1], m[2]);
	if ((m = t.match(/^\d{1,2}\/(\d{1,2})\/(\d{4})/))) return montar(m[2], m[1]);
	if ((m = t.match(/^(\d{1,2})[/-](\d{2}|\d{4})$/))) return montar(m[2], m[1]);
	if ((m = semAcento(t).toLowerCase().match(/^([a-z]{3})[a-z]*[\s/.-]+(\d{2}|\d{4})$/)) && MESES.includes(m[1])) return montar(m[2], MESES.indexOf(m[1]) + 1);
	return '';
}

/** CEP com hífen (o zero do começo, que o Excel tira, volta). '' quando não é um CEP. */
function cepDe(v) {
	const d = digitos(v);
	if (d.length < 7 || d.length > 8) return '';
	const c = d.padStart(8, '0');
	return `${c.slice(0, 5)}-${c.slice(5)}`;
}

/** 0, 1 ou 2 a partir do número ou do nome; null quando não reconhece. */
function situacaoDe(v) {
	const t = chave(v);
	if (!t) return 0;
	if (SITUACOES[t] !== undefined) return Number(t);
	const achada = Object.entries(SITUACOES).find(([, nome]) => chave(nome) === t);
	return achada ? Number(achada[0]) : null;
}

/** Motivo da lista com a grafia da tela; o que não está na lista fica como veio. */
function motivoDe(v) {
	const t = texto(v);
	return MOTIVOS.find((m) => chave(m) === chave(t)) || t;
}

/**
 * Uma linha da planilha conferida: { linha, dados, subregiao (texto da planilha), problemas, avisos }. Com `problemas` a linha
 * não entra; `avisos` são campos ajustados ou deixados em branco.
 */
function lerLinha(celulas, mapa, numero) {
	const problemas = [];
	const avisos = [];
	const dados = {};
	let subregiao = '';
	for (const c of COLUNAS) {
		const bruto = mapa[c.campo] === undefined ? '' : celulas[mapa[c.campo]];
		const t = texto(bruto);
		if (c.tipo === 'subregiao') { subregiao = t; continue; }
		if (c.tipo === 'mes') {
			dados[c.campo] = mesDe(t);
			if (!dados[c.campo]) problemas.push(t ? `Mês não reconhecido: "${t.slice(0, 30)}".` : 'Sem o mês do emplacamento.');
			continue;
		}
		if (c.tipo === 'inteiro') {
			const n = Number(t);
			dados[c.campo] = t && Number.isInteger(n) && n >= 0 && n <= 2147483647 ? n : null;
			if (t && dados[c.campo] === null) avisos.push(`${c.rotulo} não é um número inteiro e ficou em branco.`);
			continue;
		}
		if (c.tipo === 'cep') {
			dados[c.campo] = cepDe(t) || null;
			if (t && !dados[c.campo]) avisos.push('CEP inválido ficou em branco.');
			continue;
		}
		if (c.tipo === 'situacao') {
			const s = situacaoDe(t);
			dados[c.campo] = s === null ? 0 : s;
			if (s === null) avisos.push(`Situação "${t.slice(0, 30)}" não existe: entrou como Pendente.`);
			continue;
		}
		if (c.tipo === 'motivo') { dados[c.campo] = motivoDe(t).slice(0, TAMANHO_MOTIVO) || null; continue; }
		if (c.campo === 'chassi') {
			dados.chassi = t.replace(/\s/g, '').toUpperCase();
			if (!dados.chassi) problemas.push('Sem o chassi.');
			else if (dados.chassi.length > c.tamanho) problemas.push(`Chassi com mais de ${c.tamanho} caracteres.`);
			else if (!/^[A-Z0-9-]+$/.test(dados.chassi)) problemas.push('Chassi com caracteres inválidos (use só letras e números).');
			continue;
		}
		const valor = c.campo === 'placa' || c.tamanho === 2 ? t.toUpperCase() : t;
		if (valor.length > c.tamanho) avisos.push(`${c.rotulo} foi cortado em ${c.tamanho} caracteres.`);
		dados[c.campo] = valor.slice(0, c.tamanho) || null;
	}
	if (dados.quant === null) dados.quant = 1;
	if (dados.situacao !== PERDIDO && dados.motivo_vendas_perdidas) {
		dados.motivo_vendas_perdidas = null;
		avisos.push('O motivo só vale para venda perdida e ficou em branco.');
	}
	return { linha: numero, dados, subregiao, problemas, avisos };
}

/**
 * Acompanhamento conferido a partir do corpo da tela: só os campos que vieram. `atual` é o registro gravado (o motivo depende da
 * situação). Lança ErroBaixa(422) com todos os problemas.
 */
function normalizarAcompanhamento(d, atual = {}) {
	const problemas = [];
	const novo = {};
	const veio = (campo) => d[campo] !== undefined;
	if (veio('situacao')) {
		const s = situacaoDe(d.situacao);
		if (s === null) problemas.push('Escolha a situação: pendente, vendido ou perdido.');
		else novo.situacao = s;
	}
	if (veio('motivo')) {
		const m = motivoDe(d.motivo);
		if (m.length > TAMANHO_MOTIVO) problemas.push(`O motivo vai até ${TAMANHO_MOTIVO} caracteres.`);
		novo.motivo_vendas_perdidas = m || null;
	}
	if (veio('observacoes')) {
		const o = String(d.observacoes ?? '').trim();
		if (o.length > TAMANHO_OBSERVACOES) problemas.push(`As observações vão até ${TAMANHO_OBSERVACOES} caracteres.`);
		novo.observacoes = o || null;
	}
	if (veio('subregiao')) {
		const s = Number(d.subregiao || 0);
		if (!Number.isInteger(s) || s < 0) problemas.push('Sub-região inválida.');
		else novo.subregiao_id = s || null;
	}
	const situacao = novo.situacao !== undefined ? novo.situacao : Number(atual.situacao) || 0;
	const motivo = novo.motivo_vendas_perdidas !== undefined ? novo.motivo_vendas_perdidas : texto(atual.motivo_vendas_perdidas);
	const mexeu = novo.situacao !== undefined || novo.motivo_vendas_perdidas !== undefined;
	if (mexeu && situacao === PERDIDO && !motivo) problemas.push('Informe o motivo da venda perdida.');
	if (mexeu && situacao !== PERDIDO) novo.motivo_vendas_perdidas = null;
	if (!problemas.length && !Object.keys(novo).length) problemas.push('Nada para alterar.');
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return novo;
}

module.exports = { SITUACOES, MOTIVOS, COLUNAS, PERDIDO, erro, texto, digitos, chave, mapearCabecalho, mesDe, cepDe, situacaoDe, motivoDe, lerLinha, normalizarAcompanhamento };
