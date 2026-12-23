const documentos = require('../../../utils/documentos');
const { ieValida } = require('../../../utils/inscricao_estadual');
const t = require('./tabelas');
const exigencias = require('./exigencias');
const pagamentoFrete = require('./pagamento_frete');

/*
 * Regras puras do cadastro de MDF-e (sem banco): normaliza o corpo da tela e lista todos os problemas de uma vez, com
 * as validações do btnGravarClick do desktop (u_cadastroMDFE.pas) e as que a transmissão (NFe.pas) precisa para não ser
 * rejeitada. O que depende do banco (empresa, transação, série, municípios, documentos próprios, seguradoras) é
 * conferido em gravacao.js.
 *
 * Diferente do desktop (correções):
 *   - placa no formato antigo ou Mercosul, gravada com hífen como o desktop (ABC-1D23);
 *   - CPF/CNPJ conferidos pelo dígito (condutor, proprietários, CIOT, seguradora, pedágio, contratante);
 *   - CIOT e NCM exigidos quando a SEFAZ os exige (exigencias.js; o pagamento do frete, que pode vir do CT-e, em gravacao.js);
 *   - chave de acesso com 44 dígitos, dígito verificador e modelo conferidos (55 NF-e, 57 CT-e) e coerente com o tipo
 *     de emitente (1 só CT-e; 2 e 3 só NF-e), sem chave repetida;
 *   - inscrição estadual do proprietário conferida para a UF (ou ISENTO);
 *   - reboque de terceiro grava "NÃO" em reboque_proprietario, que é o que a transmissão confere para mandar os dados
 *     do proprietário (o desktop gravava vazio e eles nunca iam para a SEFAZ);
 *   - o tipo de proprietário do reboque grava o código (0, 1 ou 2), e não o texto do combo cortado em um caractere.
 */

const texto = (v, max) => {
	const s = String(v ?? '').replace(/\s+/g, ' ').trim();
	return max ? s.slice(0, max) : s;
};
const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const numero = (v) => {
	if (v === null || v === undefined || v === '') return 0;
	const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
	return Number.isFinite(n) ? n : NaN;
};
const r2 = (v) => Math.round(v * 100) / 100;
const sim = (v) => v === true || v === 'S' || v === 's' || v === 1 || v === '1' || v === 'true';
const dataIso = (v) => {
	const s = String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(s) && s > '1900-01-01' && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) ? s : '';
};

/** Placa sem hífen (ABC1234 ou ABC1D23) ou '' se inválida. */
function placaLimpa(v) {
	const p = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
	return /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(p) ? p : '';
}
/** Placa como o desktop grava (máscara "AAA-9999"). */
const placaGravada = (limpa) => (limpa ? `${limpa.slice(0, 3)}-${limpa.slice(3)}` : '');

/** CPF (11) ou CNPJ (14) válido; devolve os dígitos ou ''. */
function cpfCnpj(v) {
	const d = digitos(v);
	if (d.length === 11) return documentos.cpfValido(d) ? d : '';
	if (d.length === 14) return documentos.cnpjValido(d) ? d : '';
	return '';
}
const cpfFormatado = (d) => (d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : d);
const cnpjFormatado = (d) => (d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : d);
const documentoFormatado = (d) => (d.length === 11 ? cpfFormatado(d) : cnpjFormatado(d));

/** Chave de acesso (NF-e/CT-e) com 44 dígitos e dígito verificador (módulo 11) válido. */
function chaveValida(chave) {
	if (!/^\d{44}$/.test(chave)) return false;
	let soma = 0;
	let peso = 2;
	for (let i = 42; i >= 0; i--) {
		soma += Number(chave[i]) * peso;
		peso = peso === 9 ? 2 : peso + 1;
	}
	const resto = soma % 11;
	const dv = resto < 2 ? 0 : 11 - resto;
	return dv === Number(chave[43]);
}
/** Modelo do documento pela chave (posições 21 e 22): 55 NF-e, 57 CT-e. */
const modeloDaChave = (chave) => chave.slice(20, 22);
const TIPO_DO_MODELO = { 55: 'NFE', 57: 'CTE' };

const cep = (v) => {
	const d = digitos(v);
	return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : '';
};

/** Proprietário (do veículo ou do reboque) quando não é o emitente. */
function proprietario(p, rotulo, problemas, { exigirRntrc }) {
	const dados = {
		nome: texto(p && p.nome, t.TAMANHOS.proprietario_nome),
		documento: cpfCnpj(p && p.cpf_cnpj),
		ie: texto(p && p.ie, t.TAMANHOS.ie).toUpperCase(),
		rntrc: digitos(p && p.rntrc).slice(0, exigirRntrc ? t.TAMANHOS.rntrc_reboque : t.TAMANHOS.rntrc_proprietario),
		uf: texto(p && p.uf).toUpperCase(),
		tipo: String(p && p.tipo !== undefined && p.tipo !== null && p.tipo !== '' ? p.tipo : '1'),
	};
	if (!dados.nome) problemas.push(`Informe o nome ou a razão social do proprietário ${rotulo}.`);
	if (!digitos(p && p.cpf_cnpj)) problemas.push(`Informe o CPF/CNPJ do proprietário ${rotulo}.`);
	else if (!dados.documento) problemas.push(`O CPF/CNPJ do proprietário ${rotulo} é inválido.`);
	if (!t.UFS.includes(dados.uf)) problemas.push(`Informe a UF do proprietário ${rotulo}.`);
	if (!dados.ie) problemas.push(`Informe a inscrição estadual do proprietário ${rotulo} (ou ISENTO).`);
	else if (t.UFS.includes(dados.uf) && !ieValida(dados.ie, dados.uf)) problemas.push(`A inscrição estadual do proprietário ${rotulo} é inválida para ${dados.uf}.`);
	if (exigirRntrc && dados.rntrc.length !== 8) problemas.push(`Informe o RNTRC do proprietário ${rotulo} com 8 dígitos.`);
	if (!t.PROPRIETARIOS[dados.tipo]) problemas.push(`Tipo de proprietário ${rotulo} inválido.`);
	return dados;
}

function local(l, rotulo, problemas) {
	const dados = { uf: texto(l && l.uf).toUpperCase(), municipio: Number(digitos(l && l.municipio)) || 0, cep: cep(l && l.cep) };
	if (!t.UFS.includes(dados.uf)) problemas.push(`Informe a UF de ${rotulo}.`);
	if (!dados.municipio) problemas.push(`Informe a cidade de ${rotulo}.`);
	if (digitos(l && l.cep) && !dados.cep) problemas.push(`O CEP de ${rotulo} deve ter 8 dígitos.`);
	return dados;
}

function veiculo(v, problemas) {
	const placa = placaLimpa(v && v.placa);
	const dados = {
		placa: placaGravada(placa),
		uf: texto(v && v.uf).toUpperCase(),
		renavam: digitos(v && v.renavam),
		tara: numero(v && v.tara),
		peso: numero(v && v.peso),
		carroceria: String((v && v.carroceria) || '00'),
		rodado: String((v && v.rodado) || ''),
		eixos: String((v && v.eixos) || 'NENHUM'),
		lacre: texto(v && v.lacre, t.TAMANHOS.lacre),
		proprio: !(v && v.proprio === false) && !(v && v.proprio === 'N'),
		proprietario: null,
	};
	if (!placa) problemas.push('Informe a placa do veículo (ABC1234 ou ABC1D23).');
	if (!t.UFS.includes(dados.uf)) problemas.push('Informe a UF da placa do veículo.');
	if (dados.renavam.length < 9 || dados.renavam.length > t.TAMANHOS.renavam) problemas.push('O RENAVAM do veículo deve ter de 9 a 11 dígitos.');
	if (!Number.isFinite(dados.tara) || dados.tara <= 0 || dados.tara > 999999) problemas.push('Informe a tara do veículo em kg (até 999.999).');
	if (!Number.isFinite(dados.peso) || dados.peso < 0 || dados.peso > 99999999) problemas.push('O peso (capacidade) do veículo em kg é inválido.');
	if (!t.CARROCERIAS[dados.carroceria]) problemas.push('Tipo de carroceria do veículo inválido.');
	if (!t.RODADOS[dados.rodado]) problemas.push('Informe o tipo de rodado do veículo.');
	if (!t.EIXOS.nomes[dados.eixos]) problemas.push('Quantidade de eixos inválida.');
	if (!dados.proprio) dados.proprietario = proprietario(v && v.proprietario, 'do veículo', problemas, { exigirRntrc: false });
	return dados;
}

function reboque(r, problemas, placaVeiculo) {
	if (!r) return null;
	const placa = placaLimpa(r.placa);
	const dados = {
		placa: placaGravada(placa),
		uf: texto(r.uf).toUpperCase(),
		renavam: digitos(r.renavam),
		tara: numero(r.tara),
		capacidade: numero(r.capacidade),
		carroceria: String(r.carroceria || '00'),
		proprio: !(r.proprio === false || r.proprio === 'N'),
		proprietario: null,
	};
	if (!placa) problemas.push('Informe a placa do reboque (ABC1234 ou ABC1D23).');
	else if (dados.placa === placaVeiculo) problemas.push('O reboque não pode ter a mesma placa do veículo.');
	if (!t.UFS.includes(dados.uf)) problemas.push('Informe a UF do reboque.');
	if (!dados.renavam || dados.renavam.length > 11) problemas.push('Informe o RENAVAM do reboque (até 11 dígitos).');
	if (!Number.isFinite(dados.tara) || dados.tara <= 0 || dados.tara > 999999) problemas.push('Informe a tara do reboque em kg (até 999.999).');
	if (!Number.isFinite(dados.capacidade) || dados.capacidade <= 0 || dados.capacidade > 999999) problemas.push('Informe a capacidade do reboque em kg (até 999.999).');
	if (!t.CARROCERIAS[dados.carroceria]) problemas.push('Tipo de carroceria do reboque inválido.');
	if (!dados.proprio) dados.proprietario = proprietario(r.proprietario, 'do reboque', problemas, { exigirRntrc: true });
	return dados;
}

function listaDe(valor, limite, rotulo, problemas) {
	const lista = Array.isArray(valor) ? valor : [];
	if (lista.length > limite) problemas.push(`No máximo ${limite} ${rotulo}.`);
	return lista.slice(0, limite);
}

function condutores(lista, problemas) {
	const vistos = new Set();
	const dados = [];
	listaDe(lista, t.LIMITES.condutores, 'condutores', problemas).forEach((c, i) => {
		const nome = texto(c && c.nome, t.TAMANHOS.condutor_nome);
		const cpf = digitos(c && c.cpf);
		if (!nome) problemas.push(`Informe o nome do ${i + 1}º condutor.`);
		if (cpf.length !== 11 || !documentos.cpfValido(cpf)) problemas.push(`O CPF do condutor ${nome || i + 1} é inválido.`);
		else if (vistos.has(cpf)) problemas.push(`O condutor ${nome} está repetido.`);
		vistos.add(cpf);
		dados.push({ codigo: Number(c && c.codigo) || 0, nome, cpf: cpfFormatado(cpf) });
	});
	if (!dados.length) problemas.push('Informe ao menos um condutor.');
	return dados;
}

function ciots(lista, problemas) {
	const vistos = new Set();
	return listaDe(lista, t.LIMITES.ciots, 'CIOT', problemas).map((c, i) => {
		const numeroCiot = digitos(c && c.numero);
		const documento = cpfCnpj(c && c.cpf_cnpj);
		const responsavel = texto(c && c.responsavel, t.TAMANHOS.ciot_responsavel);
		if (numeroCiot.length !== 12) problemas.push(`O ${i + 1}º CIOT deve ter 12 dígitos.`);
		else if (vistos.has(numeroCiot)) problemas.push(`O CIOT ${numeroCiot} está repetido.`);
		vistos.add(numeroCiot);
		if (!responsavel) problemas.push(`Informe o responsável do CIOT ${numeroCiot || i + 1}.`);
		if (!documento) problemas.push(`O CPF/CNPJ do responsável do CIOT ${numeroCiot || i + 1} é inválido.`);
		return { numero: numeroCiot, responsavel, cpf_cnpj: documento ? documentoFormatado(documento) : '' };
	});
}

function seguros(lista, problemas) {
	const vistos = new Set();
	return listaDe(lista, t.LIMITES.seguros, 'seguros', problemas).map((s, i) => {
		const dados = {
			seguradora: Number(s && s.seguradora) || 0,
			apolice: texto(s && s.apolice, t.TAMANHOS.apolice),
			averbacao: texto(s && s.averbacao, t.TAMANHOS.averbacao),
		};
		if (!dados.seguradora) problemas.push(`Escolha a seguradora do ${i + 1}º seguro.`);
		const chave = `${dados.seguradora}|${dados.apolice}|${dados.averbacao}`.toUpperCase();
		if (dados.seguradora && vistos.has(chave)) problemas.push(`O ${i + 1}º seguro está repetido.`);
		vistos.add(chave);
		return dados;
	});
}

function documentosReferenciados(lista, emitente, problemas) {
	const esperado = t.DOCUMENTO_DO_EMITENTE[emitente];
	const vistas = new Set();
	const dados = listaDe(lista, t.LIMITES.documentos, 'documentos', problemas).map((d, i) => {
		const chave = digitos(d && d.chave);
		const codigo = Number(d && d.codigo) || 0;
		// O tipo vem do modelo da chave (55 NF-e, 57 CT-e): o desktop chegou a gravar CT-e como NF-e
		const tipo = TIPO_DO_MODELO[modeloDaChave(chave)] || String((d && d.tipo) || '').toUpperCase();
		const rotulo = chave || `${i + 1}º documento`;
		if (!chaveValida(chave)) problemas.push(`A chave de acesso ${rotulo} é inválida (44 dígitos com o dígito verificador).`);
		else if (!TIPO_DO_MODELO[modeloDaChave(chave)]) problemas.push(`A chave ${chave} não é de NF-e nem de CT-e.`);
		else if (esperado && tipo !== esperado) {
			problemas.push(`Com o tipo de emitente escolhido, o MDF-e só pode ter ${esperado === 'CTE' ? 'CT-e' : 'NF-e'} (${rotulo}).`);
		}
		if (chave && vistas.has(chave)) problemas.push(`O documento ${chave} está repetido.`);
		vistas.add(chave);
		return { tipo, codigo, chave };
	});
	if (!dados.length) problemas.push(`Informe ao menos ${esperado === 'CTE' ? 'um CT-e' : 'uma NF-e'} referenciado.`);
	return dados;
}

/** Os dados normalizados no formato de exigencias.js. */
const paraExigencias = (d) => ({
	modal: d.modal, emitente: d.emitente, transportador: d.transportador, veiculo_proprio: d.veiculo.proprio,
	documentos: d.documentos.length, ciots: d.ciots.length, ncm: d.carga.ncm,
});

/**
 * Normaliza e confere o corpo da tela.
 * @returns {{ dados: object, problemas: string[] }}
 */
function normalizar(body = {}, { colunas = {} } = {}) {
	const problemas = [];
	const emitente = String(body.emitente || '');
	const transportador = String(body.transportador || '');
	const dados = {
		filial: Number(body.filial) || 0,
		transacao: Number(body.transacao) || 0,
		serie: Number(body.serie) || 0,
		numero: Number(digitos(body.numero)) || 0,
		data_emissao: dataIso(body.data_emissao),
		vendedor: Number(body.vendedor) || 0,
		emitente,
		transportador,
		unidade_carga: String(body.unidade_carga || ''),
		modal: String(body.modal || ''),
		rntrc: digitos(body.rntrc),
		codigo_porto: texto(body.codigo_porto, t.TAMANHOS.codigo_porto),
		carregamento: local(body.carregamento, 'carregamento', problemas),
		descarregamento: local(body.descarregamento, 'descarregamento', problemas),
		carga_fracionada: sim(body.carga_fracionada),
		municipios_descarga: [],
		trajeto: [],
		pedagio: {
			fornecedor: digitos(body.pedagio && body.pedagio.fornecedor),
			responsavel: digitos(body.pedagio && body.pedagio.responsavel),
			comprovante: digitos(body.pedagio && body.pedagio.comprovante),
			valor: numero(body.pedagio && body.pedagio.valor),
		},
		seguro_responsavel: String(body.seguro_responsavel || '1'),
		carga: {
			valor: numero(body.carga && body.carga.valor),
			peso: numero(body.carga && body.carga.peso),
			unidade: String((body.carga && body.carga.unidade) || '01'),
			tipo: String((body.carga && body.carga.tipo) || '05'),
			produto: texto(body.carga && body.carga.produto, t.TAMANHOS.produto),
			ncm: digitos(body.carga && body.carga.ncm),
		},
		contratante: {
			nome: texto(body.contratante && body.contratante.nome, t.TAMANHOS.contratante_nome),
			documento: digitos(body.contratante && body.contratante.documento),
		},
		observacoes: texto(body.observacoes, t.TAMANHOS.observacoes),
		dados_adicionais: Array.from({ length: t.LIMITES.dados }, (_, i) => texto(Array.isArray(body.dados_adicionais) ? body.dados_adicionais[i] : '', t.TAMANHOS.dados)),
	};

	if (!dados.filial) problemas.push('Escolha a empresa.');
	if (!dados.transacao) problemas.push('Escolha a transação.');
	if (!dados.serie) problemas.push('Escolha a série.');
	if (!dados.data_emissao) problemas.push('Informe a data de emissão.');
	if (!t.EMITENTES[emitente]) problemas.push('Escolha o tipo de emitente.');
	if (!t.TRANSPORTADORES[transportador]) problemas.push('Escolha o tipo de transportador.');
	if (!t.UNIDADES_CARGA[dados.unidade_carga]) problemas.push('Escolha a unidade de carga.');
	if (!t.MODAIS[dados.modal]) problemas.push('Escolha o tipo de transporte (modal).');
	if (dados.rntrc.length !== 8) problemas.push('O RNTRC deve ter 8 dígitos.');

	dados.veiculo = veiculo(body.veiculo, problemas);
	dados.reboque = reboque(body.reboque, problemas, dados.veiculo.placa);

	// Carga fracionada: várias cidades de descarregamento, todas da UF de descarregamento (a cidade principal entra na lista)
	if (dados.carga_fracionada) {
		if (colunas.carga_fracionada === false) problemas.push('O banco desta empresa ainda não tem a carga fracionada. Atualize o banco pelo MaestriaTech desktop.');
		if (!t.TIPOS_CARGA_FRACIONADA.includes(dados.carga.tipo)) problemas.push('Na carga fracionada, o tipo de carga deve ser 01 - Granel sólido ou 12 - Granel pressurizada.');
		const lista = listaDe(body.municipios_descarga, t.LIMITES.municipios_descarga, 'cidades de descarregamento', problemas)
			.map((m) => Number(digitos(m)) || 0).filter(Boolean);
		dados.municipios_descarga = [...new Set([dados.descarregamento.municipio, ...lista].filter(Boolean))];
	}

	// Percurso: UFs por onde passa, sem repetir e sem a de carregamento/descarregamento no meio
	const ufs = listaDe(body.trajeto, t.LIMITES.trajeto, 'UFs no percurso', problemas).map((u) => texto(u).toUpperCase());
	for (const uf of ufs) {
		if (!t.UFS.includes(uf)) problemas.push(`UF ${uf || 'vazia'} inválida no percurso.`);
		else if (dados.trajeto.includes(uf)) problemas.push(`A UF ${uf} está repetida no percurso.`);
		else dados.trajeto.push(uf);
	}

	// Vale-pedágio: com o fornecedor, exige o responsável pelo pagamento e o comprovante (a SEFAZ rejeita sem eles)
	// Só vai para a SEFAZ com o CNPJ do fornecedor (como a transmissão do desktop); zeros valem como vazio
	const p = dados.pedagio;
	const zerado = (v) => !/[1-9]/.test(v);
	if (zerado(p.fornecedor)) p.fornecedor = '';
	if (zerado(p.responsavel)) p.responsavel = '';
	if (p.fornecedor && (p.fornecedor.length !== 14 || !documentos.cnpjValido(p.fornecedor))) problemas.push('O CNPJ do fornecedor do vale-pedágio é inválido.');
	if (p.responsavel && !cpfCnpj(p.responsavel)) problemas.push('O CPF/CNPJ do responsável pelo pagamento do vale-pedágio é inválido.');
	else if (p.responsavel) p.responsavel = documentoFormatado(p.responsavel);
	if (Number(p.comprovante) > 2147483647) problemas.push('O número do comprovante do vale-pedágio deve ter até 10 dígitos.');
	if (!Number.isFinite(p.valor) || p.valor < 0 || p.valor > 99999999) problemas.push('Valor do vale-pedágio inválido.');

	if (!t.RESPONSAVEIS_SEGURO[dados.seguro_responsavel]) problemas.push('Responsável pelo seguro inválido.');
	const c = dados.carga;
	if (!Number.isFinite(c.valor) || c.valor <= 0 || c.valor > 99999999) problemas.push('Informe o valor total da carga.');
	if (!Number.isFinite(c.peso) || c.peso <= 0 || c.peso > 99999999) problemas.push('Informe o peso bruto total da carga.');
	if (!t.UNIDADES_PESO[c.unidade]) problemas.push('Unidade do peso da carga inválida.');
	if (!t.TIPOS_CARGA.nomes[c.tipo]) problemas.push('Tipo de carga inválido.');
	if (!c.produto) problemas.push('Informe o produto predominante.');
	if (c.ncm && c.ncm.length !== 8) problemas.push('O NCM do produto predominante deve ter 8 dígitos.');
	if (dados.contratante.documento) {
		const doc = cpfCnpj(dados.contratante.documento);
		if (!doc) problemas.push('O CPF/CNPJ do contratante é inválido.');
		else dados.contratante.documento = documentoFormatado(doc);
		if (!dados.contratante.nome) problemas.push('Informe o nome do contratante.');
	}

	dados.condutores = condutores(body.condutores, problemas);
	dados.ciots = ciots(body.ciots, problemas);
	dados.seguros = seguros(body.seguros, problemas);
	dados.documentos = documentosReferenciados(body.documentos, emitente, problemas);
	// Sem o campo, a alteração mantém o que está gravado; a lista vazia apaga
	if (body.pagamentos !== undefined) {
		const p = pagamentoFrete.normalizar(body.pagamentos);
		dados.pagamentos = p.pagamentos;
		if (colunas.pagamento === false && p.pagamentos.length) problemas.push(pagamentoFrete.SEM_TABELAS);
		else problemas.push(...p.problemas);
	}
	problemas.push(...exigencias.conferirCiotNcm(paraExigencias(dados)));
	if (Number.isFinite(c.valor)) c.valor = r2(c.valor);
	if (Number.isFinite(c.peso)) c.peso = r2(c.peso);
	return { dados, problemas: [...new Set(problemas)] };
}

/** Quantidade de NF-e e de CT-e referenciados (totalizaDocumentos do desktop). */
const totaisDocumentos = (docs) => ({
	nfe: docs.filter((d) => d.tipo === 'NFE').length,
	cte: docs.filter((d) => d.tipo === 'CTE').length,
});

module.exports = {
	normalizar, paraExigencias, totaisDocumentos, chaveValida, modeloDaChave, placaLimpa, placaGravada, cpfCnpj, documentoFormatado, cpfFormatado, cep, digitos, texto,
};
