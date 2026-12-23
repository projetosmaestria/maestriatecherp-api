const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { algarismos } = require('./formatar');
const { normalizarCst } = require('./blocoC');

/*
 * SPED Fiscal: validação prévia (decisão 7 da etapa 2, docs/sped_fiscal/motor.md). Devolve { bloqueios, avisos } com
 * mensagens para o usuário (sem nomes de tabela), cada uma com o grupo, a quantidade e até 30 exemplos.
 *
 * Bloqueiam a geração (o validador da Receita recusaria o arquivo ou ele sairia errado):
 *   - período não sincronizado no espelho fiscal (notas ou CT-e do faturamento fora do espelho);
 *   - participante sem CPF/CNPJ, com documento inválido, sem cidade do IBGE, sem endereço ou não cadastrado;
 *   - CFOP incompatível com a entrada/saída (entrada com CFOP 5, 6 ou 7; saída com 1, 2 ou 3);
 *   - CST do ICMS com tributação fora da tabela;
 *   - chave de acesso inválida (tamanho ou dígito verificador) em NF-e, NFC-e e CT-e;
 *   - unidade usada no documento sem conversão no cadastro do produto;
 *   - CT-e sem participante;
 *   - problemas do CIAP (bem sem conta contábil, centro de custo ou nota; crédito sem o código do ajuste);
 *   - ressarcimento de ST do SAX Web aberto, com notas mudadas depois de fechado ou sem o código ou o protocolo do ajuste;
 *   - problemas do bloco E, H e 1 (ajuste com código inválido, obrigação sem código de receita, inventário não
 *     encerrado ou fora do prazo, conta do inventário faltando) e qualquer erro do escritor (campo obrigatório vazio,
 *     tamanho, formato);
 *   - nota sem CFOP no cabeçalho (ficaria fora do arquivo).
 * Só avisam: CST vazio (usado 090), nota própria não transmitida (fica de fora), CSOSN em empresa do regime normal e
 * CST em empresa do Simples, nota sem itens no espelho, total da nota diferente da soma do C190, inutilização fora da faixa, produto sem NCM, modelo 01 que fica de
 * fora sem a opção de notas de serviço, vencimento sem parâmetro e os demais avisos do motor.
 */

const PRI = bancoEmpresa.banco('principal');
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const texto = (v) => String(v ?? '').trim();
const MAX_EXEMPLOS = 30;
const TRIBUTACOES = new Set(['00', '02', '10', '15', '20', '30', '40', '41', '50', '51', '53', '60', '61', '70', '90']);

const REGISTROS = {
	'0000': 'Empresa', '0002': 'Empresa', '0005': 'Empresa', '0100': 'Contador', '0150': 'Participantes (clientes e fornecedores)',
	'0190': 'Unidades', '0200': 'Produtos e serviços', '0205': 'Produtos e serviços', '0220': 'Unidades dos produtos', '0300': 'CIAP', '0305': 'CIAP', '0600': 'CIAP', '0400': 'Transações',
	'0450': 'Informações complementares', '0460': 'Observações', '0500': 'Plano de contas',
	C100: 'Notas fiscais', C101: 'Notas fiscais (DIFAL)', C110: 'Notas fiscais', C113: 'Notas fiscais', C120: 'Importação', C170: 'Itens das notas',
	C176: 'Ressarcimento de ST', C190: 'Resumo das notas', C195: 'Ajustes das notas', C197: 'Ajustes das notas', C500: 'Contas de energia, água e gás',
	C590: 'Contas de energia, água e gás', D100: 'Conhecimentos de transporte', D190: 'Conhecimentos de transporte', D500: 'Comunicação e telecomunicação',
	D590: 'Comunicação e telecomunicação', E100: 'Apuração do ICMS', E110: 'Apuração do ICMS', E111: 'Ajustes da apuração do ICMS',
	E112: 'Ajustes da apuração do ICMS', E113: 'Ajustes da apuração do ICMS', E115: 'Apuração do ICMS', E116: 'Obrigações do ICMS',
	E200: 'Apuração da ST', E210: 'Apuração da ST', E220: 'Ajustes da ST', E250: 'Obrigações da ST', E300: 'Apuração do DIFAL/FCP',
	E310: 'Apuração do DIFAL/FCP', E311: 'Ajustes do DIFAL/FCP', E316: 'Obrigações do DIFAL/FCP', E500: 'Apuração do IPI', E510: 'Apuração do IPI',
	E520: 'Apuração do IPI', E530: 'Ajustes do IPI', G110: 'CIAP', G125: 'CIAP', G130: 'CIAP', G140: 'CIAP', H005: 'Inventário', H010: 'Inventário', H020: 'Inventário', H030: 'Inventário',
	K010: 'Estoque (bloco K)', K100: 'Estoque (bloco K)', K200: 'Estoque (bloco K)', K220: 'Estoque (bloco K)', K230: 'Estoque (bloco K)', K235: 'Estoque (bloco K)', K280: 'Estoque (bloco K)', 1010: 'Outras informações', 1100: 'Exportação', 1105: 'Exportação', 1400: 'Valor agregado por município',
	1700: 'Documentos em formulário', 1710: 'Documentos em formulário', 1900: 'Apuração em separado', 1920: 'Apuração em separado',
	1921: 'Apuração em separado', 1926: 'Apuração em separado', ESPELHO: 'Espelho fiscal', NOTA: 'Notas fiscais',
};
const BLOQUEIA_AVISO = /participante sem CPF\/CNPJ|participante sem a cidade|participante sem endereço|CNPJ inválido|CPF inválido|não cadastrad|participante inválido|não está no cadastro do produto|item inválido|não existe no plano contábil|exterior sem o código do país/;

class Lista {
	constructor(registros = REGISTROS) { this.grupos = new Map(); this.registros = registros; }
	add(reg, mensagem, exemplo) {
		const chave = `${reg}|${mensagem}`;
		if (!this.grupos.has(chave)) this.grupos.set(chave, { registro: reg, grupo: this.registros[reg] || 'Arquivo', mensagem, quantidade: 0, exemplos: [] });
		const g = this.grupos.get(chave);
		g.quantidade++;
		if (exemplo && g.exemplos.length < MAX_EXEMPLOS && !g.exemplos.includes(exemplo)) g.exemplos.push(exemplo);
	}
	lista() { return [...this.grupos.values()]; }
}

/** Dígito verificador da chave de 44 posições (módulo 11, pesos 2 a 9). */
function chaveValida(chave) {
	const c = algarismos(chave);
	if (c.length !== 44) return false;
	let soma = 0;
	let peso = 2;
	for (let i = 42; i >= 0; i--) { soma += Number(c[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
	const resto = soma % 11;
	const dv = resto < 2 ? 0 : 11 - resto;
	return dv === Number(c[43]);
}

/** Notas e CT-e do faturamento do período que ainda não foram para o espelho fiscal. */
async function pendentesEspelho(filial, dtIni, dtFin) {
	const repl = { filial: Number(filial), inicio: dtIni, fim: dtFin };
	const [[nf], [cte], [esp]] = await Promise.all([
		consultar(`SELECT COUNT(*) n FROM ${PRI}.cad_nf N JOIN ${PRI}.series S ON S.CODIGO = N.SERIE AND S.FILIAL = N.FILIAL
			WHERE N.FILIAL = :filial AND S.GERAR = 'S' AND N.ERRO_GRAV <> 'S' AND N.NUMERO_NF <> 0 AND N.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim
			AND NOT EXISTS (SELECT 1 FROM ${PRI}.cad_nf_espelho E WHERE E.CODIGO = N.CODIGO)`, repl),
		consultar(`SELECT COUNT(*) n FROM ${PRI}.cad_cte N JOIN ${PRI}.series S ON S.CODIGO = N.LIG_ID_SERIE AND S.FILIAL = N.LIG_ID_FILIAL
			WHERE N.LIG_ID_FILIAL = :filial AND S.GERAR = 'S' AND N.NUMERO_CTE <> 0 AND N.DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim
			AND NOT EXISTS (SELECT 1 FROM ${PRI}.cad_cte_espelho E WHERE E.ID_CTE = N.ID_CTE)`, repl).catch(() => [{ n: 0 }]),
		consultar(`SELECT COUNT(*) n FROM ${PRI}.cad_nf_espelho WHERE FILIAL = :filial AND DATA_SAIDA_ENTRADA BETWEEN :inicio AND :fim`, repl),
	]);
	return { notas: Number(nf && nf.n) || 0, ctes: Number(cte && cte.n) || 0, noEspelho: Number(esp && esp.n) || 0 };
}

/**
 * Confere o resultado do motor (motor.gerar) e a sincronização do espelho.
 * ctx = { filial, dtIni, dtFin, pendentes (opcional: resultado de pendentesEspelho, testes) }
 */
async function verificar(ctx, r) {
	const bloqueios = new Lista();
	const avisos = new Lista();
	const dados = r.dados || {};
	const empresa = dados.empresa || {};

	// 1. sincronização do espelho
	const p = ctx.pendentes || await pendentesEspelho(ctx.filial, r.dtIni, r.dtFin);
	if (p.notas || p.ctes) {
		const partes = [p.notas ? `${p.notas} nota(s)` : '', p.ctes ? `${p.ctes} CT-e` : ''].filter(Boolean).join(' e ');
		bloqueios.add('ESPELHO', `Período não sincronizado: ${partes} do faturamento ainda não estão no espelho fiscal. Sincronize em Contábil e Escrita > Espelho fiscal antes de gerar.`);
	}
	if (!p.noEspelho && !p.notas) avisos.add('ESPELHO', 'Não há notas no espelho fiscal neste período: o arquivo sai sem movimento.');

	// 2. notas e itens do espelho
	const regimeSimples = ['S', 'SE'].includes(texto(empresa.REGIME_TRIBUT).toUpperCase());
	for (const nota of dados.notas || []) {
		if (!nota.sit) continue; // ficou de fora do arquivo
		const ident = `nota ${nota.NUMERO_NF} (${nota.ENT_SAI === 'S' ? 'saída' : 'entrada'}${nota.DATA_SAIDA_ENTRADA ? ` de ${String(nota.DATA_SAIDA_ENTRADA).slice(0, 10).split('-').reverse().join('/')}` : ''})`;
		const modelo = texto(nota.MODELO);
		if (['55', '65', '57', '67'].includes(modelo) && !nota.sit.cancelada) {
			const chave = algarismos(nota.CHAVE_NFE);
			if (chave && !chaveValida(chave)) bloqueios.add('C100', 'Chave de acesso inválida (tamanho ou dígito verificador): corrija a chave na nota.', ident);
			else if (!chave && (nota.ORIGEM === 'P' || modelo === '55')) bloqueios.add('C100', 'Nota eletrônica sem a chave de acesso.', ident);
		}
		if (nota.sit.cancelada) continue;
		const itens = (nota.itens || []).filter((it) => Number(it.PRODUTO) > 0);
		if (!itens.length && !(nota.servicos || []).length) avisos.add('NOTA', 'Nota sem itens no espelho: o resumo da nota usa os valores do cabeçalho.', ident);
		for (const it of itens) {
			const cfop = algarismos(it.CFOP) || algarismos(String(nota.CFOP || '').split(/[^0-9.]/)[0]);
			if (cfop && nota.ENT_SAI === 'E' && ['5', '6', '7'].includes(cfop[0])) bloqueios.add('C170', 'CFOP de saída numa nota de entrada.', `${ident}, item ${it.ITEM}: CFOP ${cfop}`);
			if (cfop && nota.ENT_SAI === 'S' && ['1', '2', '3'].includes(cfop[0])) bloqueios.add('C190', 'CFOP de entrada numa nota de saída.', `${ident}, item ${it.ITEM}: CFOP ${cfop}`);
			const bruto = algarismos(it.CST);
			if (!bruto) { avisos.add('C170', 'Item sem o CST do ICMS: foi usado 090 (outras).', `${ident}, item ${it.ITEM}`); continue; }
			const { cst, csosn } = normalizarCst(it.CST);
			if (!csosn && !TRIBUTACOES.has(cst.slice(1))) bloqueios.add('C170', 'CST do ICMS inválido (tributação fora da tabela).', `${ident}, item ${it.ITEM}: CST ${it.CST}`);
			else if (csosn && nota.ENT_SAI === 'S' && !regimeSimples) avisos.add('C170', 'Saída com CSOSN (Simples Nacional) numa empresa do regime normal: convertido para o CST.', `${ident}, item ${it.ITEM}: ${it.CST}`);
			else if (!csosn && nota.ENT_SAI === 'S' && nota.ORIGEM === 'P' && regimeSimples) avisos.add('C170', 'Saída com CST numa empresa do Simples Nacional (o esperado é o CSOSN).', `${ident}, item ${it.ITEM}: ${it.CST}`);
		}
	}
	// notas que ficaram de fora: sem CFOP no cabeçalho bloqueia (o documento existe e sumiria do arquivo); o modelo 01 e
	// a própria não transmitida avisam (as regras do Guia para as demais exclusões não pedem ação)
	for (const [motivo, qtd] of Object.entries((r.resumo && r.resumo.excluidas) || {})) {
		if (/modelo 01/.test(motivo)) avisos.add('C100', `${qtd} nota(s) de serviço (modelo 01) ficaram de fora: marque "Escriturar notas de serviço" se elas devem entrar.`);
		else if (motivo === 'nota sem CFOP') bloqueios.add('C100', `${qtd} nota(s) sem o CFOP no cabeçalho ficariam fora do arquivo: corrija o CFOP da nota e sincronize o espelho fiscal.`);
		else if (motivo === 'nota própria não transmitida') avisos.add('C100', `${qtd} nota(s) própria(s) ainda não transmitida(s) à SEFAZ ficaram de fora: transmita ou cancele antes de gerar o arquivo.`);
	}
	// CT-e sem participante
	for (const reg of r.registros || []) {
		if (reg.REG === 'D100') {
			if (reg._dispensar !== true && !texto(reg.COD_PART)) bloqueios.add('D100', 'Conhecimento de transporte sem o tomador/remetente (participante).', `CT-e ${reg.NUM_DOC}`);
		}
	}

	// 3. avisos e bloqueios do motor
	for (const a of r.avisos || []) {
		const exemplo = a.chave ? `${a.chave}: ${a.mensagem}` : a.mensagem;
		const msg = traduzir(a);
		if (BLOQUEIA_AVISO.test(a.mensagem)) bloqueios.add(a.reg, msg, exemplo); else avisos.add(a.reg, msg, exemplo);
	}
	for (const b of r.bloqueios || []) bloqueios.add(b.reg, b.mensagem, b.chave);

	// 4. erros do escritor (o arquivo não passaria no validador)
	for (const e of r.erros || []) {
		bloqueios.add(e.reg, `Registro ${e.reg}${e.campo ? `, campo ${e.campo}` : ''}: ${e.mensagem}.`, `linha ${e.linha}`);
	}
	return { bloqueios: bloqueios.lista(), avisos: avisos.lista() };
}

/** Mensagem do aviso do motor em texto para o usuário (agrupável: sem o código do registro no meio). */
function traduzir(a) {
	const m = a.mensagem;
	const tabela = [
		[/participante sem CPF\/CNPJ/, 'Cliente ou fornecedor sem CPF/CNPJ no cadastro.'],
		[/participante sem a cidade/, 'Cliente ou fornecedor sem a cidade (código do IBGE) no cadastro.'],
		[/participante sem endereço/, 'Cliente ou fornecedor sem endereço no cadastro.'],
		[/CNPJ inválido/, 'CNPJ inválido no cadastro do cliente ou fornecedor.'],
		[/CPF inválido/, 'CPF inválido no cadastro do cliente ou fornecedor.'],
		[/exterior sem o código do país/, 'Participante do exterior sem o país no cadastro.'],
		[/(cliente|fornecedor) \d+ não cadastrado/, 'Cliente ou fornecedor da nota não existe no cadastro.'],
		[/(produto|serviço) \d+ não cadastrado/, 'Produto ou serviço da nota não existe no cadastro.'],
		[/não está no cadastro do produto/, 'Unidade usada na nota sem conversão no cadastro do produto: cadastre a unidade (com o fator) no produto.'],
		[/produto sem NCM/, 'Produto sem NCM no cadastro.'],
		[/(VL_DOC .* difere|soma do resumo por CST\/CFOP .* diferente) do total/, 'Total da nota diferente da soma dos itens (resumo por CST/CFOP).'],
		[/nota sem itens no espelho/, 'Nota sem itens no espelho: o resumo da nota usa os valores do cabeçalho.'],
		[/unidade do item não encontrada/, 'Unidade do item não encontrada no cadastro do produto: usada a unidade do documento.'],
		[/CSOSN .* convertido/, 'CSOSN convertido para o CST nas saídas.'],
		[/item sem CST/, 'Item sem o CST do ICMS: foi usado 090 (outras).'],
		[/inutilização .* fora da faixa/, 'Inutilização fora da faixa de números usada no período (não entra nos documentos em formulário).'],
		[/dia de vencimento/, m.charAt(0).toUpperCase() + m.slice(1) + '.'],
		[/conta .* não existe no plano contábil/, 'Conta contábil do inventário ou do CIAP não existe no plano contábil.'],
	];
	for (const [re, t] of tabela) if (re.test(m)) return t;
	return m.charAt(0).toUpperCase() + m.slice(1) + (/[.!?]$/.test(m) ? '' : '.');
}

/** Monta o arquivo (sem gravar) e confere. ctx = o do motor.gerar. */
async function validar(ctx) {
	const motor = require('./motor');
	const r = await motor.gerar(ctx);
	const v = await verificar({ filial: ctx.filial, pendentes: ctx.pendentes }, r);
	return { ...v, resultado: r };
}

module.exports = { validar, verificar, chaveValida, pendentesEspelho, traduzir, Lista, BLOQUEIA_AVISO, REGISTROS };
