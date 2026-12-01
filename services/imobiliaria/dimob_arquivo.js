const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const documentos = require('../../utils/documentos');

/*
 * Imobiliária > Imposto de renda > Dimob (arquivo da Receita): geração do TXT da Dimob, sem HTTP.
 * SAX desktop: IMOBILIARIA/forms_cadastro/u_cadastroDimob.pas (GerarDimob, btnGravarClick e DadosEmpresa), com as consultas
 * sqlDimob e sqlMvtoDimob de data_module/u_dm_IrpfImobiliaria.dfm — versão do develop corrigida no commit 40e3c317c.
 *
 * Leiaute (idêntico ao desktop, byte a byte; linhas com CRLF; codificação ANSI/latin1):
 *   Header : "DIMOB" + 369 brancos                                                                    (374 posições)
 *   R01    : "R01" + CNPJ(14) + ano(4) + retificadora(1) + recibo(10) + situação especial(1)
 *            + data do evento ddmmaaaa(8, zeros sem a situação) + tipo da situação(2) + razão social(60)
 *            + CPF do responsável(11) + endereço e número(120) + UF(2) + código do município(4) + município(30) (270)
 *   R02    : "R02" + CNPJ(14) + ano(4) + sequencial(7) + CPF/CNPJ do locador(14) + nome do locador(60)
 *            + CPF/CNPJ do locatário(14) + nome do locatário(60) + número do contrato(6) + início do contrato ddmmaaaa(8)
 *            + 12 × [aluguel(14) + comissão(14) + imposto(14)] em centavos + "U" + endereço do imóvel(60) + CEP(8)
 *            + código do município(4) + 20 brancos + UF(2) + 10 brancos                                         (799)
 *   T9     : "T9" + 100 brancos                                                                              (102)
 * R02: um por par proprietário × locatário de uma locação do ano (mvto_irpf_cnpj) das filiais com a mesma raiz de CNPJ do
 * declarante; os valores somados por competência são BASE_CALCULO (aluguel), VALOR_TAXA_DIMOB e VALOR_IR_DIMOB das linhas
 * do par (e das de outro locatário da locação sem par próprio); locação sem nenhum valor no ano fica de fora. O endereço, o
 * CEP e a UF do imóvel são os do cadastro do locatário; o município, pela tabela do desktop (padrão por estado e, nos
 * demais estados, o do declarante; as cidades fora da tabela voltam como aviso). Textos sem acento (Acentos do desktop) e
 * cortados no tamanho do campo.
 *
 * Diferença de propósito: o município do declarante no R01 é a cidade do cadastro da empresa (o desktop gravava "MARINGA"
 * fixo, a cidade da Ingá — na Ingá dá o mesmo).
 */

class ErroArquivo extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const PRI = () => `\`${bancoEmpresa.prefixo()}_principal\``;
const PUB = () => `\`${bancoEmpresa.prefixo()}_publico\``;
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
// Texto do banco como o desktop o lê (sem trim; BLOB em latin1)
const s = (v) => (v === undefined || v === null ? '' : Buffer.isBuffer(v) ? v.toString('latin1') : String(v));
const soNumero = (v) => s(v).replace(/\D/g, '');
const inteiro = (v) => { const x = parseInt(v, 10); return Number.isFinite(x) ? x : 0; };
const CRLF = '\r\n';

/* ---------------------------------------------------------------------------------------------------------------
 * Funções de texto do desktop (Funcoes.pas)
 * ------------------------------------------------------------------------------------------------------------- */

const TROCAS = [['Á', 'A'], ['á', 'a'], ['Â', 'A'], ['â', 'a'], ['Ã', 'A'], ['ã', 'a'], ['À', 'A'], ['à', 'a'], ['Ç', 'C'], ['ç', 'c'],
	['É', 'E'], ['é', 'e'], ['Ê', 'E'], ['ê', 'e'], ['È', 'E'], ['è', 'e'], ['Í', 'I'], ['í', 'i'], ['Î', 'I'], ['î', 'i'], ['Ì', 'I'], ['ì', 'i'],
	['Ó', 'O'], ['ó', 'o'], ['Ô', 'O'], ['ô', 'o'], ['Õ', 'O'], ['õ', 'o'], ['Ò', 'O'], ['ò', 'o'], ['Ú', 'U'], ['ú', 'u'], ['Û', 'U'], ['û', 'u'],
	['Ù', 'U'], ['ù', 'u'], ['Ü', 'U'], ['ü', 'u'], ['º', 'o.'], ['ª', 'a.'], ['°', '.'], ['&', 'E'], ['\x1F', '']];
/** Acentos(): as mesmas trocas, na mesma ordem. */
function acentos(texto) {
	let t = s(texto);
	for (const [de, para] of TROCAS) t = t.split(de).join(para);
	return t;
}
/** Espacos(): completa até `qtd` com `caractere` ('E' à direita do texto; 'D' à esquerda) e corta no tamanho. */
function espacos(texto, qtd, lado, caractere) {
	let t = s(texto);
	while (t.length < qtd) t = lado === 'D' ? caractere + t : t + caractere;
	return lado === 'D' ? t.slice(t.length - qtd) : t.slice(0, qtd);
}
/** Campo de tamanho fixo (Campo() do GerarDimob). */
const campo = (texto, tamanho) => espacos(s(texto).slice(0, tamanho), tamanho, 'E', ' ');
/** FormatFloat('000...', v) para inteiros não negativos (arredondado como o Delphi: metade para longe do zero). */
const zeros = (v, tamanho) => String(Math.round(Math.abs(n(v)))).padStart(tamanho, '0');
/** UpperCase() do Delphi: só a..z. */
const maiusculas = (t) => s(t).replace(/[a-z]/g, (c) => c.toUpperCase());
const ddmmaaaa = (d) => {
	const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s(d));
	return m && m[1] > '1900' ? `${m[3]}${m[2]}${m[1]}` : '30121899';
};

/* ---------------------------------------------------------------------------------------------------------------
 * Tabela de municípios do desktop (código da Receita)
 * ------------------------------------------------------------------------------------------------------------- */

function codigoMunicipio(uf, cidade) {
	const T = {
		PR: { MARINGA: '7691', LONDRINA: '7667' },
		MS: { DOURADOS: '9073', DOURDOS: '9073', 'CAMPO GRANDE': '9051', 'NOVA ANDRADINA': '9123', 'PONTA PORA': '9131' },
		GO: { ANAPOLIS: '9221' }, MG: { 'BELO HORIZONTE': '4123' }, RJ: { 'RIO DE JANEIRO': '6001' }, SC: { BLUMENAU: '8047' }, SP: { PEDERNEIRAS: '6835' },
	};
	return (T[uf] && T[uf][cidade]) || '';
}
function municipioPadrao(uf, codDeclarante) {
	return { MS: '9073', RJ: '6001', SC: '8047', SP: '6835', PR: '7691' }[uf] || zeros(codDeclarante, 4);
}

/* ---------------------------------------------------------------------------------------------------------------
 * Declarante e validações
 * ------------------------------------------------------------------------------------------------------------- */

/** Dados do declarante do cadastro da empresa (DadosEmpresa do desktop). */
async function declarante(filial) {
	const [e] = await consultar(`SELECT E.FILIAL filial, E.RAZAO_SOCIAL razao_social, E.NOME_FANTASIA nome_fantasia, E.ENDERECO endereco, E.NUMERO numero,
			E.CIDADE cidade, E.ESTADO estado, E.CEP cep, E.DIMOB_COD_MUNICIPIO cod_municipio, E.ID_REPRESENTANTE representante, E.CNPJ cnpj,
			C.NOME responsavel_nome, C.CPF responsavel_cpf
		FROM ${PRI()}.empresas E LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = E.ID_REPRESENTANTE WHERE E.FILIAL = :f`, { f: n(filial) });
	if (!e) return null;
	return {
		filial: n(e.filial), cnpj: s(e.cnpj).trim(), razao_social: acentos(e.razao_social).trim(), nome_fantasia: s(e.nome_fantasia).trim(),
		endereco: acentos(e.endereco).trim(), numero: s(e.numero).trim(), cep: s(e.cep).trim(), cidade: s(e.cidade).trim(), estado: s(e.estado).trim(),
		cod_municipio: n(e.cod_municipio) > 0 ? String(n(e.cod_municipio)) : '', responsavel_nome: acentos(e.responsavel_nome).trim(),
	};
}

/**
 * Valida os dados da tela (btnGravarClick do desktop) e completa com o cadastro da empresa. d: { filial, ano, cod_municipio,
 * cpf_responsavel, retificadora ('S'|'N'), recibo, situacao_especial ('S'|'N'), data_situacao (AAAA-MM-DD), tipo_situacao
 * (1..4), razao_social?, endereco?, numero?, estado? }. Lança 'invalido' (422) com todos os problemas.
 */
async function validar(d = {}, acesso = {}) {
	const erros = [];
	const filial = inteiro(d.filial);
	const ano = inteiro(d.ano);
	let empresa = null;
	if (!filial) erros.push('Escolha a empresa (declarante).');
	else {
		empresa = await declarante(filial);
		if (!empresa) erros.push(`Empresa ${filial} não encontrada.`);
		else if (Array.isArray(acesso.filiais) && !acesso.filiais.includes(filial)) erros.push(`A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	}
	if (!ano || ano < 2000 || ano > new Date().getFullYear()) erros.push('Informe o ano-calendário.');
	const cod = inteiro(String(d.cod_municipio ?? '').trim());
	if (cod <= 0 || cod > 9999 || !/^\d+$/.test(String(d.cod_municipio ?? '').trim())) {
		erros.push('Informe o código do município do declarante (tabela de municípios da Receita Federal, até 4 dígitos).');
	}
	if (!documentos.cpfValido(d.cpf_responsavel)) erros.push('CPF do responsável inválido.');
	const retificadora = String(d.retificadora || 'N').toUpperCase() === 'S';
	const recibo = inteiro(d.recibo);
	if (retificadora && (recibo <= 0 || recibo > 9999999999)) erros.push('Declaração retificadora: informe o número do recibo da declaração que será retificada.');
	const especial = String(d.situacao_especial || 'N').toUpperCase() === 'S';
	const tipo = inteiro(d.tipo_situacao);
	const data = /^\d{4}-\d{2}-\d{2}$/.test(String(d.data_situacao || '')) ? String(d.data_situacao) : '';
	if (especial && (!data || tipo < 1 || tipo > 4)) erros.push('Situação especial: informe a data do evento e o tipo da situação.');

	// Ordem IRPF do ano (o movimento da Dimob é gerado nela)
	let ordem = null;
	if (filial && ano && empresa) {
		[ordem] = await consultar(`SELECT ID_ORDEM id, EXERCICIO_IR exercicio_ir FROM ${PRI()}.ordens_irpf WHERE LIG_ID_FILIAL = :f AND EXERCICIO = :a ORDER BY ID_ORDEM LIMIT 1`,
			{ f: filial, a: ano });
		if (!ordem) erros.push('Não foi gerado movimento para Dimob desta empresa/ano-calendário: cadastre a ordem e gere o movimento em Consulta imposto de renda.');
	}
	// A Dimob é da empresa inteira (raiz do CNPJ): todas as filiais dela precisam estar liberadas ao usuário
	let filiais = [];
	if (empresa) {
		const raiz = soNumero(empresa.cnpj).slice(0, 8);
		const todas = await consultar(`SELECT FILIAL f, CNPJ c FROM ${PRI()}.empresas`);
		filiais = todas.filter((x) => soNumero(x.c).slice(0, 8) === raiz).map((x) => n(x.f));
		if (!raiz) erros.push('A empresa não tem CNPJ no cadastro.');
		const fora = Array.isArray(acesso.filiais) ? filiais.filter((f) => !acesso.filiais.includes(f)) : [];
		if (fora.length) erros.push(`A Dimob reúne todas as filiais do CNPJ ${empresa.cnpj}: as empresas ${fora.join(', ')} não estão liberadas para você.`);
	}
	if (erros.length) throw new ErroArquivo('invalido', erros.join(' '), { erros });

	return {
		filial, ano, filiais, ordem: { id: n(ordem.id) },
		cnpj: empresa.cnpj, razao_social: d.razao_social !== undefined && String(d.razao_social).trim() ? acentos(String(d.razao_social).trim()) : empresa.razao_social,
		endereco: d.endereco !== undefined && String(d.endereco).trim() ? acentos(String(d.endereco).trim()) : empresa.endereco,
		numero: d.numero !== undefined && String(d.numero).trim() ? String(d.numero).trim() : empresa.numero,
		estado: d.estado !== undefined && String(d.estado).trim() ? String(d.estado).trim().toUpperCase() : empresa.estado,
		cidade: empresa.cidade, cod_municipio: cod, cpf_responsavel: soNumero(d.cpf_responsavel),
		retificadora, recibo: retificadora ? recibo : 0, especial, data_situacao: especial ? data : '', tipo_situacao: especial ? tipo : 0,
	};
}

/* ---------------------------------------------------------------------------------------------------------------
 * Geração
 * ------------------------------------------------------------------------------------------------------------- */

/**
 * Monta o arquivo a partir dos parâmetros validados `p`. Devolve { nome, linhas, conteudo (Buffer latin1), resumo }.
 * Só leitura no banco.
 */
async function montar(p) {
	const cnpj = soNumero(p.cnpj);
	const linhas = [];
	linhas.push(`DIMOB${espacos(' ', 369, 'E', ' ')}`);
	linhas.push(`R01${cnpj}${zeros(p.ano, 4)}${p.retificadora ? 1 : 0}${zeros(p.recibo, 10)}${p.especial ? 1 : 0}`
		+ `${p.especial ? `${p.data_situacao.slice(8, 10)}${p.data_situacao.slice(5, 7)}${p.data_situacao.slice(0, 4)}` : '00000000'}${zeros(p.tipo_situacao, 2)}`
		+ `${campo(acentos(p.razao_social), 60)}${campo(p.cpf_responsavel, 11)}${campo(`${acentos(p.endereco)} ${p.numero}`, 120)}${campo(p.estado, 2)}`
		+ `${zeros(p.cod_municipio, 4)}${espacos(maiusculas(acentos(p.cidade)).trim(), 30, 'E', ' ')}`);

	// Pares do ano (sqlDimob) e as linhas do movimento (sqlMvtoDimob, numa consulta só)
	const pares = await consultar(`SELECT DISTINCT J.EXERCICIO ano, J.LIG_ID_FILIAL filial, J.LIG_ID_LOCACAO locacao, J.LIG_ID_PROPRIETARIO proprietario,
			J.LIG_ID_LOCATARIO locatario, C.NOME locatario_nome, C.CPF locatario_documento, F.RAZAO_SOCIAL proprietario_nome, F.CNPJ proprietario_documento,
			DATE_FORMAT(L.DATA_VIGENCIA_INICIAL, '%Y-%m-%d') inicio, C.ENDERECO endereco, C.NUMERO numero, C.CEP cep, C.CIDADE cidade, C.ESTADO estado
		FROM ${PRI()}.mvto_irpf_cnpj J
		LEFT JOIN ${PRI()}.locacoes L ON L.ID_LOCACAO = J.LIG_ID_LOCACAO
		INNER JOIN ${PUB()}.cad_clie C ON C.CODIGO = J.LIG_ID_LOCATARIO
		INNER JOIN ${PUB()}.cad_forn F ON F.CODIGO = J.LIG_ID_PROPRIETARIO
		WHERE J.EXERCICIO = :ano AND J.LIG_ID_LOCATARIO <> 0
		ORDER BY J.LIG_ID_FILIAL, F.RAZAO_SOCIAL, C.NOME`, { ano: p.ano });
	const mvto = await consultar(`SELECT a.COMPETENCIA competencia, a.LIG_ID_FILIAL filial, a.LIG_ID_PROPRIETARIO proprietario, a.LIG_ID_LOCATARIO locatario,
			a.LIG_ID_LOCACAO locacao, a.BASE_CALCULO base, a.VALOR_TAXA_DIMOB taxa, a.VALOR_IR_DIMOB ir,
			EXISTS (SELECT 1 FROM ${PRI()}.mvto_irpf_cnpj c WHERE c.EXERCICIO = a.EXERCICIO AND c.LIG_ID_FILIAL = a.LIG_ID_FILIAL
				AND c.LIG_ID_PROPRIETARIO = a.LIG_ID_PROPRIETARIO AND c.LIG_ID_LOCACAO = a.LIG_ID_LOCACAO AND c.LIG_ID_LOCATARIO = a.LIG_ID_LOCATARIO) tem_par
		FROM ${PRI()}.mvto_irpf_dimob a WHERE a.EXERCICIO = :ano ORDER BY a.COMPETENCIA, a.ID_CONTROLE`, { ano: p.ano });
	const porPropLocacao = new Map();
	for (const m of mvto) {
		const k = `${n(m.proprietario)}|${n(m.locacao)}`;
		if (!porPropLocacao.has(k)) porPropLocacao.set(k, []);
		porPropLocacao.get(k).push(m);
	}

	const filiais = new Set(p.filiais);
	const avisos = { municipios: [], nomes_cortados: [], sem_documento: [], sem_inicio: [] };
	const totais = Array.from({ length: 12 }, (_, i) => ({ mes: i + 1, aluguel: 0, taxa: 0, ir: 0 }));
	let sequencial = 0;
	let semValor = 0;
	let considerados = 0;
	for (const par of pares) {
		if (!filiais.has(n(par.filial))) continue;
		considerados++;
		// Linhas do par: do locatário do par e de outro locatário da locação sem par próprio (sem filtro de empresa, como o desktop)
		const linhasPar = (porPropLocacao.get(`${n(par.proprietario)}|${n(par.locacao)}`) || [])
			.filter((m) => n(m.locatario) === n(par.locatario) || !n(m.tem_par));
		const bruto = Array(13).fill(0);
		const taxa = Array(13).fill(0);
		const ir = Array(13).fill(0);
		for (const m of linhasPar) {
			const c = n(m.competencia);
			if (c < 1 || c > 12) continue;
			bruto[c] += n(m.base);
			taxa[c] += n(m.taxa);
			ir[c] += n(m.ir);
		}
		const r2 = (v) => Math.round(v * 100) / 100;
		let temValor = false;
		for (let i = 1; i <= 12; i++) if (r2(bruto[i]) !== 0 || r2(taxa[i]) !== 0 || r2(ir[i]) !== 0) temValor = true;
		if (!temValor) { semValor++; continue; }
		sequencial++;

		const quem = `Locação ${n(par.locacao)} - ${s(par.locatario_nome).trim()}`;
		const nomeProp = acentos(par.proprietario_nome);
		const nomeLoc = acentos(par.locatario_nome);
		if (nomeProp.length > 60) avisos.nomes_cortados.push(`${quem}: nome do proprietário com ${nomeProp.length} letras (cortado em 60)`);
		if (nomeLoc.length > 60) avisos.nomes_cortados.push(`${quem}: nome do locatário com ${nomeLoc.length} letras (cortado em 60)`);
		if (!soNumero(par.locatario_documento)) avisos.sem_documento.push(`${quem}: locatário sem CPF/CNPJ`);
		if (!soNumero(par.proprietario_documento)) avisos.sem_documento.push(`${quem}: proprietário ${s(par.proprietario_nome).trim()} sem CPF/CNPJ`);
		const inicio = ddmmaaaa(par.inicio);
		if (inicio === '30121899') avisos.sem_inicio.push(`${quem}: contrato sem data de início (gravado 30/12/1899)`);

		let linha = `R02${cnpj}${zeros(p.ano, 4)}${zeros(sequencial, 7)}${campo(soNumero(par.proprietario_documento), 14)}${campo(nomeProp, 60)}`
			+ `${campo(soNumero(par.locatario_documento), 14)}${campo(nomeLoc, 60)}${zeros(par.locacao, 6)}${inicio}`;
		for (let i = 1; i <= 12; i++) {
			linha += zeros(bruto[i] * 100, 14) + zeros(taxa[i] * 100, 14) + zeros(ir[i] * 100, 14);
			totais[i - 1].aluguel += bruto[i];
			totais[i - 1].taxa += taxa[i];
			totais[i - 1].ir += ir[i];
		}
		const uf = s(par.estado);
		const cidade = maiusculas(acentos(s(par.cidade).trim()));
		let municipio = codigoMunicipio(uf, cidade);
		if (!municipio) {
			municipio = municipioPadrao(uf, p.cod_municipio);
			avisos.municipios.push(`${quem}: ${s(par.cidade).trim()}/${uf} fora da tabela, gravado o código ${municipio}`);
		}
		linha += `U${campo(`${acentos(par.endereco)},${s(par.numero)}`, 60)}${espacos(soNumero(par.cep).slice(0, 8), 8, 'D', '0')}${municipio}`
			+ `${espacos(' ', 20, 'E', ' ')}${campo(uf, 2)}${espacos(' ', 10, 'E', ' ')}`;
		linhas.push(linha);
	}
	linhas.push(`T9${espacos(' ', 100, 'E', ' ')}`);

	// ANSI/latin1 como o desktop; caractere fora do latin1 vira "?"
	const texto = linhas.map((l) => l.replace(/[^\x00-\xFF]/g, '?')).join(CRLF) + CRLF;
	const r2 = (v) => Math.round(v * 100) / 100;
	return {
		nome: `Dimob${p.ano}.txt`,
		linhas,
		conteudo: Buffer.from(texto, 'latin1'),
		resumo: {
			pares: considerados, locacoes: sequencial, sem_valor: semValor,
			meses: totais.map((t) => ({ mes: t.mes, aluguel: r2(t.aluguel), taxa: r2(t.taxa), ir: r2(t.ir) })),
			total: {
				aluguel: r2(totais.reduce((x, t) => x + t.aluguel, 0)), taxa: r2(totais.reduce((x, t) => x + t.taxa, 0)), ir: r2(totais.reduce((x, t) => x + t.ir, 0)),
			},
			avisos,
			tamanhos: { header: linhas[0].length, r01: linhas[1].length, r02: [...new Set(linhas.slice(2, -1).map((l) => l.length))], t9: linhas[linhas.length - 1].length },
		},
	};
}

module.exports = { ErroArquivo, declarante, validar, montar, _interno: { acentos, espacos, campo, zeros, codigoMunicipio, municipioPadrao, maiusculas, ddmmaaaa } };
