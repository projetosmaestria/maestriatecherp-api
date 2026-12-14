const layout = require('./layout');

/*
 * Regras da geração do NOTFIS (uFrmGeracaoArquivoNotfis.pas): conferência do formulário, nome do arquivo e montagem
 * dos dados do layout a partir das linhas do banco (empresa, transportadora, notas e destinatários).
 *
 * Diferente do desktop (decisões em docs/notfis/01_levantamento.md):
 *  - a embarcadora (311/501) é a empresa que emitiu as notas; o desktop mandava os dados da transportadora;
 *  - o remetente do cabeçalho e a UF geradora são os da empresa escolhida, não os da filial logada;
 *  - ICMS retido, IPI, PIS e COFINS vão com o valor da nota (o desktop multiplicava por 100);
 *  - as datas e horas que o desktop não preenche saem com zeros (o desktop gravava 30/12/1899);
 *  - a identificação do intercâmbio segue o layout ("NOTDDMMHHMMS" / "NOT50DDMMSSS"), e não o nome do arquivo cortado.
 */

class ErroNotfis extends Error {
	constructor(status, message, detalhes = null) {
		super(message);
		this.status = status;
		this.detalhes = detalhes;
	}
}

const MAX_NOTAS = 3000;
const MAX_DIAS = 366;
const VERSOES = Object.keys(layout.VERSOES);

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const inteiro = (v) => (/^\d{1,10}$/.test(String(v ?? '').trim()) ? Number(String(v).trim()) : 0);
const txt = (v) => (Buffer.isBuffer(v) ? v.toString('latin1') : String(v ?? '')).trim();
const maiusculo = (v) => txt(v).toUpperCase();
const juntar = (...partes) => partes.map(txt).filter(Boolean).join(' ');
const p2 = (v) => String(v).padStart(2, '0');

function dataIso(v) {
	const s = txt(v).slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
	const d = new Date(`${s}T12:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : '';
}

const dataBr = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

/** Data e hora local da API. */
function agora() {
	const d = new Date();
	return { data: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`, hora: `${p2(d.getHours())}:${p2(d.getMinutes())}` };
}

/** Primeiro dia do mês da data (padrão da data inicial, como o desktop). */
const inicioDoMes = (iso) => `${iso.slice(0, 8)}01`;

/** Corpo da prévia/geração normalizado. */
function dadosDoCorpo(corpo = {}) {
	return {
		id: inteiro(corpo.id),
		empresa: inteiro(corpo.empresa),
		expedicao: inteiro(corpo.expedicao),
		transportadora: inteiro(corpo.transportadora),
		data_inicial: dataIso(corpo.data_inicial),
		data_final: dataIso(corpo.data_final),
		versao: VERSOES.includes(txt(corpo.versao)) ? txt(corpo.versao) : '',
		sequencia: inteiro(corpo.sequencia),
	};
}

/**
 * Conferência do formulário. Sem expedição, a transportadora e o período são obrigatórios (como o desktop); com
 * expedição, a transportadora e as datas vêm dela.
 */
function conferirFiltro(d) {
	const erros = [];
	if (!d.empresa) erros.push('Escolha a empresa.');
	if (!d.versao) erros.push('Escolha a versão do layout (3.1 ou 5.0).');
	if (!d.sequencia) erros.push('Informe o sequencial do arquivo (1 a 999).');
	else if (d.sequencia > 999) erros.push('O sequencial vai até 999 (três dígitos no nome do arquivo).');
	if (!d.expedicao) {
		if (!d.transportadora) erros.push('Escolha a transportadora ou uma expedição.');
		if (!d.data_inicial || !d.data_final) erros.push('Informe um período válido.');
		else if (d.data_final < d.data_inicial) erros.push('A data final é anterior à inicial.');
		else if ((Date.parse(d.data_final) - Date.parse(d.data_inicial)) / 86400000 > MAX_DIAS) erros.push(`O período vai até ${MAX_DIAS} dias.`);
	}
	return erros;
}

/** Cadastro (cliente ou fornecedor) no formato do registro 312/503. */
function destinatarioDoCadastro(c) {
	const documento = txt(c.documento).replace(/\D/g, '');
	const pessoaFisica = documento.length === 11;
	let comercio = 'C';
	if (txt(c.contribuinte) === 'N') comercio = 'N';
	else if (txt(c.atividade) === 'I') comercio = 'I';
	return {
		razao: maiusculo(c.nome),
		documento,
		ie: txt(c.ie),
		suframa: '',
		endereco: maiusculo(juntar(c.endereco, c.numero, c.complemento)),
		bairro: maiusculo(c.bairro),
		cidade: maiusculo(c.cidade),
		cep: txt(c.cep),
		municipio: n(c.municipio) || '',
		uf: maiusculo(c.uf),
		telefone: txt(c.telefone),
		pais: txt(c.pais) || '1058',
		tipo: pessoaFisica ? '2' : '1',
		comercio,
	};
}

/** Empresa (embarcadora/remetente) no formato do registro 311/501. */
function embarcadoraDaEmpresa(e) {
	return {
		razao: maiusculo(e.razao),
		cnpj: txt(e.cnpj),
		ie: txt(e.ie),
		endereco: maiusculo(juntar(e.endereco, e.numero, e.complemento)),
		bairro: maiusculo(e.bairro),
		cidade: maiusculo(e.cidade),
		cep: txt(e.cep),
		municipio: n(e.municipio) || '',
		uf: maiusculo(e.uf),
		telefone: txt(e.telefone),
	};
}

/** Nota do banco no formato do registro 313/505 (+ 333/506). */
function notaDoBanco(row, destinatario, pesoCubado, ufGerador) {
	return {
		destinatario,
		serie: txt(row.serie),
		numero: n(row.numero),
		emissao: dataIso(row.emissao),
		frete: txt(row.frete),
		cfop: txt(row.cfop).replace(/\D/g, ''),
		ufGerador,
		chave: txt(row.chave),
		protocolo: n(row.protocolo) ? String(row.protocolo) : '',
		volumes: Math.trunc(n(row.volumes)),
		totalNF: r2(row.total_nf),
		totalProdutos: r2(row.total_produtos),
		pesoBruto: n(row.peso_bruto),
		pesoLiquido: n(row.peso_liquido),
		pesoCubado: Math.round(n(pesoCubado) * 10000) / 10000,
		seguro: r2(row.seguro),
		desconto: r2(row.desconto),
		outras: r2(row.outras),
		baseIcms: r2(row.base_icms),
		icms: r2(row.icms),
		baseSt: r2(row.base_st),
		st: r2(row.st),
		icmsRetido: r2(row.icms_retido),
		ipi: r2(row.ipi),
		pis: r2(row.pis),
		cofins: r2(row.cofins),
		cidade: maiusculo(row.cidade_destino),
	};
}

/** Avisos da prévia para uma nota (não impedem a geração; a transportadora pode recusar). */
function avisosDaNota(row, destinatario) {
	const avisos = [];
	if (!destinatario) avisos.push('Destinatário sem cadastro');
	else {
		if (!destinatario.documento) avisos.push('Destinatário sem CPF/CNPJ');
		if (!destinatario.cep.replace(/\D/g, '')) avisos.push('Destinatário sem CEP');
	}
	if (!txt(row.chave)) avisos.push('Nota sem chave de acesso');
	if (!n(row.peso_bruto)) avisos.push('Nota sem peso bruto');
	return avisos;
}

function resumo(notas) {
	return {
		notas: notas.length,
		total_nf: r2(notas.reduce((s, x) => s + n(x.total_nf), 0)),
		total_produtos: r2(notas.reduce((s, x) => s + n(x.total_produtos), 0)),
		peso_bruto: Math.round(notas.reduce((s, x) => s + n(x.peso_bruto), 0) * 1000) / 1000,
		volumes: notas.reduce((s, x) => s + Math.trunc(n(x.volumes)), 0),
		com_aviso: notas.filter((x) => x.avisos.length).length,
	};
}

module.exports = {
	ErroNotfis, MAX_NOTAS, VERSOES, n, r2, inteiro, txt, dataIso, dataBr, agora, inicioDoMes,
	dadosDoCorpo, conferirFiltro, destinatarioDoCadastro, embarcadoraDaEmpresa, notaDoBanco, avisosDaNota, resumo,
};
