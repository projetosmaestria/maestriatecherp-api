const b = require('../fiscal/dfe/banco');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const regras = require('./regras');
const T = require('./tabelas');
const leitura = require('./leitura');
const informados = require('./informados');
const { cnpjValido } = require('../sped_fiscal/bloco0');
const trava = require('../contabil/fechamento_fiscal/trava');

/*
 * SPED PIS/COFINS: gravação do que é informado pelo usuário, sem HTTP (docs/sped_contribuicoes/03_apuracao.md): contas
 * contábeis por CFOP, natureza das receitas sem tributação, lançamentos dos blocos F, M e 1, saldo inicial dos créditos e o
 * saldo fechado por arquivo. Tudo vale para a pessoa jurídica (raiz do CNPJ), então só grava quem tem todas as empresas
 * daquele CNPJ liberadas (decisão 3). Toda gravação do usuário vai para o log de alterações.
 */

const { n, r2, texto, cst2 } = regras;
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const usuario = (req) => Number(req.userId) || null;
const dataValida = (v) => { const d = new Date(`${v}T00:00:00Z`); return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; };
/** 'AAAA-MM' ou 'AAAA-MM-DD' -> primeiro dia do mês; '' = inválido. */
const competencia = (v) => { const m = /^(\d{4}-(0[1-9]|1[0-2]))(-\d{2})?$/.exec(texto(v)); return m ? `${m[1]}-01` : ''; };
const somarMeses = (mes, k) => { const t = Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5, 7)) - 1 + k; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}-01`; };
const mesBr = (d) => `${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** tipo: 'invalido' (422) | 'nao_encontrado' (404) | 'em_uso' (409). */
class ErroSpedContrib extends Error {
	constructor(tipo, mensagem) { super(mensagem); this.tipo = tipo; }
}
const invalido = (m) => new ErroSpedContrib('invalido', m);

/** Raiz do CNPJ da empresa, com todas as filiais dela liberadas para o usuário. */
async function raizLiberada(req, filial) {
	const naoAchou = () => new ErroSpedContrib('nao_encontrado', 'Empresa não encontrada ou não liberada para você.');
	if (!(Number(filial) > 0) || !(await filiais.liberada(req, Number(filial)))) throw naoAchou();
	const empresas = await leitura.lerEstabelecimentos(Number(filial));
	for (const e of empresas) if (!(await filiais.liberada(req, Number(e.FILIAL)))) throw new ErroSpedContrib('nao_encontrado', 'O SPED PIS/COFINS é um só para todas as empresas do mesmo CNPJ: é preciso ter todas elas liberadas para você.');
	return { raiz: leitura.raizCnpj(empresas[0].CNPJ), matriz: Number(empresas[0].FILIAL), filiais: empresas.map((e) => Number(e.FILIAL)) };
}

const inserirLinha = (tabela, linha, transaction) => b.inserir(`INSERT INTO ${PRI()}.${tabela} (${Object.keys(linha).join(', ')}) VALUES (${Object.keys(linha).map((k) => `:${k}`).join(', ')})`, linha, transaction);
const registrar = (req, tabela, entidade, registroId, antes, depois, rotulos) => auditoria.registrar(req, { tabela, entidade, registroId, acao: antes ? (depois ? 'A' : 'E') : 'I', antes, depois, rotulos });

/** Confere as contas no plano contábil: precisam existir e ser analíticas. */
async function conferirContas(codigos, transaction) {
	const unicos = [...new Set(codigos.map(Number).filter((c) => c > 0))];
	if (!unicos.length) return [];
	const linhas = await b.consultar(`SELECT CODIGO, ANA_SIN FROM ${PRI()}.plano_contabil WHERE CODIGO IN (:unicos)`, { unicos }, transaction);
	const mapa = new Map(linhas.map((l) => [Number(l.CODIGO), l]));
	return unicos.flatMap((c) => (!mapa.has(c) ? [`A conta ${c} não existe no plano contábil.`] : mapa.get(c).ANA_SIN !== 'A' ? [`A conta ${c} é sintética: escolha uma conta analítica.`] : []));
}

/* ------------------------------------------------------------------ listas (contas e naturezas): gravam a lista inteira */

async function gravarLista(req, filial, { tabela, entidade, rotulo, chave, ordem, ler }, linhas, conferir) {
	const { raiz, matriz } = await raizLiberada(req, filial);
	const erros = await conferir(linhas);
	const chaves = linhas.map(chave);
	for (const c of new Set(chaves.filter((x, i) => chaves.indexOf(x) !== i))) erros.push(`Repetido na lista: ${c}.`);
	if (erros.length) throw invalido(erros.join(' '));
	const descrever = (l) => Object.fromEntries(l.map((x) => [chave(x), ler(x)]));
	const { antes, depois } = await b.emTransacao(null, async (transaction) => {
		const atuais = await b.consultar(`SELECT * FROM ${PRI()}.${tabela} WHERE RAIZ_CNPJ = :raiz ORDER BY ${ordem} FOR UPDATE`, { raiz }, transaction);
		const porChave = new Map(atuais.map((a) => [chave(a), a]));
		const agora = new Date();
		for (const l of linhas) {
			const a = porChave.get(chave(l));
			porChave.delete(chave(l));
			if (!a) await inserirLinha(tabela, { RAIZ_CNPJ: raiz, ...l, ID_USUARIO: usuario(req), DATA_INCLUSAO: agora }, transaction);
			else if (ler(a) !== ler(l)) await b.executar(`UPDATE ${PRI()}.${tabela} SET ${Object.keys(l).map((k) => `${k} = :${k}`).join(', ')}, ID_USUARIO = :usuario, DATA_ALTERACAO = :agora WHERE ID = :id`, { ...l, usuario: usuario(req), agora, id: a.ID }, transaction);
		}
		const sobraram = [...porChave.values()].map((a) => a.ID);
		if (sobraram.length) await b.executar(`DELETE FROM ${PRI()}.${tabela} WHERE ID IN (:sobraram)`, { sobraram }, transaction);
		return { antes: descrever(atuais), depois: descrever(linhas) };
	});
	const mudou = Object.keys({ ...antes, ...depois }).filter((k) => antes[k] !== depois[k]);
	if (mudou.length) await registrar(req, tabela, entidade, matriz, antes, depois, Object.fromEntries(mudou.map((k) => [k, `${rotulo} ${k}`])));
	return { total: linhas.length, alterados: mudou.length };
}

/** contas = [{ tipo: 'RECEITA' | 'CREDITO', cfop: '' | '5102', conta }]: substitui a lista da pessoa jurídica. */
function gravarContas(req, filial, contas) {
	const linhas = (Array.isArray(contas) ? contas : []).map((c) => ({ TIPO: texto(c.tipo).toUpperCase(), CFOP: texto(c.cfop).replace(/\D/g, ''), CONTA: Number(c.conta) || 0 }));
	const nome = (l) => `${l.TIPO === 'RECEITA' ? 'Receitas' : 'Compras e despesas'}${texto(l.CFOP) ? `, CFOP ${l.CFOP}` : ', geral'}`;
	return gravarLista(req, filial, { tabela: 'sped_contrib_conta', entidade: 'Contas do SPED PIS/COFINS', rotulo: 'Conta:', chave: nome, ordem: 'TIPO, CFOP', ler: (l) => String(l.CONTA) }, linhas, async () => {
		const erros = [];
		for (const l of linhas) {
			if (!['RECEITA', 'CREDITO'].includes(l.TIPO)) erros.push('Escolha se a conta é das receitas ou das compras e despesas.');
			else if (l.CFOP && !(l.TIPO === 'RECEITA' ? /^[567]\d{3}$/ : /^[123]\d{3}$/).test(l.CFOP)) erros.push(`CFOP ${l.CFOP} não é de ${l.TIPO === 'RECEITA' ? 'saída' : 'entrada'}.`);
			if (!l.CONTA) erros.push(`Escolha a conta: ${nome(l)}.`);
		}
		return [...new Set(erros), ...await conferirContas(linhas.map((l) => l.CONTA))];
	});
}

/** naturezas = [{ cst, ncm (inteiro ou o começo; '' = todos), natureza, descricao }]: substitui a lista da pessoa jurídica. */
function gravarNaturezas(req, filial, naturezas) {
	const linhas = (Array.isArray(naturezas) ? naturezas : []).map((x) => ({ CST: cst2(x.cst), NCM: texto(x.ncm).replace(/\D/g, ''), NATUREZA: texto(x.natureza), DESCRICAO: texto(x.descricao).slice(0, 120) || null }));
	const nome = (l) => `CST ${l.CST}${texto(l.NCM) ? `, NCM ${l.NCM}` : ', todos os NCM'}`;
	return gravarLista(req, filial, { tabela: 'sped_contrib_natureza_receita', entidade: 'Naturezas da receita do SPED PIS/COFINS', rotulo: 'Natureza:', chave: nome, ordem: 'CST, NCM', ler: (l) => [l.NATUREZA, texto(l.DESCRICAO)].filter(Boolean).join(' - ') }, linhas, async () => {
		const erros = [];
		for (const l of linhas) {
			if (!T.CST_SEM_TRIBUTACAO.has(l.CST)) erros.push(`CST ${l.CST || 'vazio'}: a natureza é só das receitas sem tributação (04, 06, 07, 08 e 09).`);
			if (l.NCM.length > 8) erros.push(`NCM ${l.NCM}: informe até 8 algarismos.`);
			if (!/^\d{3}$/.test(l.NATUREZA)) erros.push(`${nome(l)}: a natureza da receita tem 3 algarismos.`);
		}
		return erros;
	});
}

/* ------------------------------------------------------------------ lançamentos */

const TIPOS = {
	OUTRA_OPERACAO: 'Outra receita ou crédito', DEPRECIACAO: 'Depreciação ou amortização', AQUISICAO_IMOBILIZADO: 'Aquisição de imobilizado', RETENCAO: 'Retenção na fonte', DEDUCAO: 'Dedução', AJUSTE_CREDITO: 'Ajuste do crédito',
	AJUSTE_CONTRIBUICAO: 'Ajuste da contribuição', USO_CREDITO: 'Ressarcimento ou compensação',
};
const ROTULOS = {
	FILIAL: 'Empresa', TIPO: 'Tipo', COMPETENCIA: 'Mês', COMPETENCIA_FIM: 'Repete até', DATA_OPERACAO: 'Data', PARTICIPANTE_TIPO: 'Cliente ou fornecedor', PARTICIPANTE: 'Código do cliente ou fornecedor', CNPJ: 'CNPJ', DESCRICAO: 'Descrição',
	DOCUMENTO: 'Documento', VALOR: 'Valor', VALOR_EXCLUIDO: 'Parte sem crédito', CST: 'CST', BASE_PIS: 'Base do PIS', ALIQUOTA_PIS: 'Alíquota do PIS', VALOR_PIS: 'PIS', BASE_COFINS: 'Base da COFINS', ALIQUOTA_COFINS: 'Alíquota da COFINS',
	VALOR_COFINS: 'COFINS', NATUREZA_CREDITO: 'Natureza do crédito', NATUREZA_RECEITA: 'Natureza da receita', RECEITA_BRUTA: 'Entra no rateio', CUMULATIVO: 'Regime cumulativo', IMPORTADO: 'Importado', BEM: 'Bem', UTILIZACAO: 'Utilização do bem',
	MES_AQUISICAO: 'Mês da aquisição', PARCELAS: 'Parcelas', NATUREZA_RETENCAO: 'Quem reteve', CODIGO_RECEITA: 'Código da receita', ORIGEM_DEDUCAO: 'Origem da dedução', SINAL: 'Acréscimo ou redução', CODIGO_AJUSTE: 'Motivo do ajuste',
	CODIGO_APURACAO: 'Código do crédito ou da contribuição', COMPETENCIA_CREDITO: 'Mês do crédito', FORMA_USO: 'Forma de uso', CONTA: 'Conta contábil',
};
const COLUNAS = Object.keys(ROTULOS);
const FORMAS = ['RESSARCIMENTO', 'COMPENSACAO', 'OUTRA_FORMA'];
const NATUREZAS_F100 = /^(0[1-8]|1[2-8])$/; // 09, 10 e 11 têm registro próprio
const valor = (v) => (texto(v) === '' ? 0 : Number(v));
const sn = (v) => (['S', true, '1', 1].includes(v) ? 'S' : 'N');
const br = (v) => r2(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Base, alíquotas e valores conferidos; base vazia = valor menos a parte sem crédito. */
function lerImpostos(corpo, l, erros, baseFixa) {
	const base = r2(l.VALOR - l.VALOR_EXCLUIDO);
	for (const t of ['PIS', 'COFINS']) {
		const informada = corpo[`base_${t.toLowerCase()}`];
		l[`BASE_${t}`] = baseFixa || texto(informada) === '' ? base : r2(informada);
		l[`ALIQUOTA_${t}`] = valor(corpo[`aliquota_${t.toLowerCase()}`]);
		if (!(l[`ALIQUOTA_${t}`] >= 0 && l[`ALIQUOTA_${t}`] < 100) || !(l[`BASE_${t}`] >= 0)) erros.push(`Base ou alíquota ${t === 'PIS' ? 'do PIS' : 'da COFINS'} inválida.`);
		l[`VALOR_${t}`] = r2((l[`BASE_${t}`] * l[`ALIQUOTA_${t}`]) / 100);
	}
}

const exigirAliquotas = (l, erros) => { if (!l.ALIQUOTA_PIS || !l.ALIQUOTA_COFINS) erros.push('Informe as alíquotas do PIS e da COFINS.'); };

const LEITORES = {
	OUTRA_OPERACAO(corpo, l, erros) {
		l.CST = cst2(corpo.cst);
		const credito = regras.CST_CREDITO.has(l.CST);
		if (l.CST === '03') erros.push('O CST 03 (imposto por unidade de medida) não é aceito aqui.');
		else if (!credito && !regras.CST_RECEITA.has(l.CST) && !['49', '99'].includes(l.CST)) erros.push('Informe o CST do PIS/COFINS.');
		if (!(l.VALOR > 0)) erros.push('Informe o valor.');
		if (credito || ['01', '02', '05'].includes(l.CST)) { lerImpostos(corpo, l, erros); exigirAliquotas(l, erros); }
		const [tipo, codigo] = [texto(corpo.participante_tipo).toUpperCase(), Number(corpo.participante) || 0];
		if (codigo) {
			if (!['CLIENTE', 'FORNECEDOR'].includes(tipo)) erros.push('Diga se é cliente ou fornecedor.');
			Object.assign(l, { PARTICIPANTE_TIPO: tipo, PARTICIPANTE: codigo });
		}
		if (credito) {
			l.NATUREZA_CREDITO = cst2(corpo.natureza_credito) || '13';
			l.IMPORTADO = sn(corpo.importado);
			if (!codigo) erros.push('Informe o fornecedor do crédito.');
			if (!NATUREZAS_F100.test(l.NATUREZA_CREDITO)) erros.push('Natureza do crédito inválida. Depreciação e aquisição de imobilizado têm lançamento próprio.');
		} else {
			l.RECEITA_BRUTA = sn(corpo.receita_bruta);
			l.CUMULATIVO = sn(corpo.cumulativo);
			if (T.CST_SEM_TRIBUTACAO.has(l.CST)) {
				l.NATUREZA_RECEITA = texto(corpo.natureza_receita);
				if (!/^\d{3}$/.test(l.NATUREZA_RECEITA)) erros.push('Informe a natureza da receita sem tributação (3 algarismos).');
			}
		}
	},
	DEPRECIACAO(corpo, l, erros) {
		l.NATUREZA_CREDITO = cst2(corpo.natureza_credito) === '11' ? '11' : '09';
		lerBem(corpo, l, erros);
	},
	AQUISICAO_IMOBILIZADO(corpo, l, erros) {
		l.NATUREZA_CREDITO = '10';
		l.PARCELAS = Number(corpo.parcelas) || 0;
		l.MES_AQUISICAO = competencia(corpo.mes_aquisicao) || null;
		if (!Number.isInteger(l.PARCELAS) || l.PARCELAS < 1 || l.PARCELAS > 360) erros.push('Informe em quantas parcelas o crédito é aproveitado.');
		if (!l.MES_AQUISICAO) erros.push('Informe o mês da aquisição.');
		else if (l.PARCELAS >= 1 && l.COMPETENCIA) {
			const fim = somarMeses(l.MES_AQUISICAO, l.PARCELAS - 1);
			if (l.MES_AQUISICAO > l.COMPETENCIA) erros.push('O crédito não pode começar antes da aquisição.');
			if (l.COMPETENCIA > fim) erros.push(`O crédito desta aquisição terminou em ${mesBr(fim)}.`);
			l.COMPETENCIA_FIM = fim > l.COMPETENCIA ? (l.COMPETENCIA_FIM && l.COMPETENCIA_FIM < fim ? l.COMPETENCIA_FIM : fim) : null;
		}
		lerBem(corpo, l, erros);
	},
	RETENCAO(corpo, l, erros) {
		l.NATUREZA_RETENCAO = texto(corpo.natureza_retencao).toUpperCase();
		l.CODIGO_RECEITA = texto(corpo.codigo_receita) || null;
		l.CUMULATIVO = sn(corpo.cumulativo);
		lerCnpj(corpo, l, erros, true);
		lerValores(corpo, l, erros);
		if (!T.RETENCOES[l.NATUREZA_RETENCAO]) erros.push('Diga quem fez a retenção.');
		if (!(l.VALOR > 0)) erros.push('Informe a base da retenção.');
		if (l.CODIGO_RECEITA && !/^\d{4}$/.test(l.CODIGO_RECEITA)) erros.push('O código da receita tem 4 algarismos.');
	},
	DEDUCAO(corpo, l, erros) {
		l.ORIGEM_DEDUCAO = texto(corpo.origem_deducao).toUpperCase();
		l.CUMULATIVO = sn(corpo.cumulativo);
		if (!T.DEDUCOES[l.ORIGEM_DEDUCAO]) erros.push('Escolha a origem da dedução.');
		lerCnpj(corpo, l, erros, l.ORIGEM_DEDUCAO !== 'MEDICAMENTOS');
		lerValores(corpo, l, erros);
	},
	AJUSTE_CREDITO(corpo, l, erros) {
		lerAjuste(corpo, l, erros);
		if (!T.CODIGO_CREDITO.test(l.CODIGO_APURACAO)) erros.push('Informe o código do tipo de crédito (ex.: 101).');
	},
	AJUSTE_CONTRIBUICAO(corpo, l, erros) {
		lerAjuste(corpo, l, erros);
		l.CUMULATIVO = sn(corpo.cumulativo);
		if (!l.CODIGO_APURACAO) l.CODIGO_APURACAO = null;
		else if (!T.CONTRIBUICOES[l.CODIGO_APURACAO]) erros.push('Código da contribuição inválido (01, 02, 31, 32, 51 ou 52).');
	},
	USO_CREDITO(corpo, l, erros) {
		l.FORMA_USO = texto(corpo.forma_uso).toUpperCase();
		l.CODIGO_APURACAO = texto(corpo.codigo_apuracao);
		l.COMPETENCIA_CREDITO = competencia(corpo.competencia_credito) || null;
		lerValores(corpo, l, erros);
		if (!FORMAS.includes(l.FORMA_USO)) erros.push('Escolha a forma de uso do crédito.');
		if (!T.CODIGO_CREDITO.test(l.CODIGO_APURACAO)) erros.push('Informe o código do tipo de crédito (ex.: 301).');
		else if ((l.FORMA_USO === 'RESSARCIMENTO' && !T.RESSARCIVEIS.has(l.CODIGO_APURACAO)) || (l.FORMA_USO === 'COMPENSACAO' && !T.COMPENSAVEIS.has(l.CODIGO_APURACAO))) erros.push(`O crédito ${l.CODIGO_APURACAO} não aceita ressarcimento ou compensação: ele só desconta a contribuição.`);
		if (!l.COMPETENCIA_CREDITO) erros.push('Informe o mês em que o crédito foi apurado.');
		else if (l.COMPETENCIA && l.COMPETENCIA_CREDITO >= l.COMPETENCIA) erros.push('O crédito usado precisa ser de um mês anterior.');
	},
};

function lerBem(corpo, l, erros) {
	l.CST = cst2(corpo.cst) || '50';
	l.BEM = texto(corpo.bem).toUpperCase();
	l.UTILIZACAO = texto(corpo.utilizacao).toUpperCase();
	l.IMPORTADO = sn(corpo.importado);
	if (!regras.CST_CREDITO.has(l.CST)) erros.push('Informe um CST de crédito (50 a 66).');
	if (!T.BENS[l.BEM]) erros.push('Escolha o tipo do bem.');
	if (!T.UTILIZACOES[l.UTILIZACAO]) erros.push('Escolha a utilização do bem.');
	if (!(l.VALOR > 0)) erros.push('Informe o valor.');
	lerImpostos(corpo, l, erros, true);
	exigirAliquotas(l, erros);
}

function lerCnpj(corpo, l, erros, obrigatorio) {
	l.CNPJ = texto(corpo.cnpj).toUpperCase().replace(/[^0-9A-Z]/g, '') || null;
	if (!l.CNPJ) { if (obrigatorio) erros.push('Informe o CNPJ.'); } else if (!cnpjValido(l.CNPJ)) erros.push('CNPJ inválido.');
}

function lerValores(corpo, l, erros) {
	l.VALOR_PIS = r2(valor(corpo.valor_pis));
	l.VALOR_COFINS = r2(valor(corpo.valor_cofins));
	if (l.VALOR_PIS < 0 || l.VALOR_COFINS < 0 || !(l.VALOR_PIS + l.VALOR_COFINS > 0)) erros.push('Informe os valores do PIS e da COFINS.');
}

function lerAjuste(corpo, l, erros) {
	l.SINAL = texto(corpo.sinal).toUpperCase();
	l.CODIGO_AJUSTE = cst2(corpo.codigo_ajuste);
	l.CODIGO_APURACAO = texto(corpo.codigo_apuracao);
	l.ALIQUOTA_PIS = valor(corpo.aliquota_pis);
	l.ALIQUOTA_COFINS = valor(corpo.aliquota_cofins);
	lerValores(corpo, l, erros);
	if (!['ACRESCIMO', 'REDUCAO'].includes(l.SINAL)) erros.push('Escolha entre acréscimo e redução.');
	if (!T.AJUSTES[l.CODIGO_AJUSTE]) erros.push('Escolha o motivo do ajuste.');
}

/** Lançamento conferido a partir do corpo da requisição (nomes em minúsculas): { linha, erros }. Sem banco. */
function lerLancamento(corpo = {}) {
	const erros = [];
	const tipo = texto(corpo.tipo).toUpperCase();
	if (!TIPOS[tipo]) return { linha: null, erros: ['Escolha o tipo do lançamento.'] };
	const l = {
		FILIAL: Number(corpo.filial) || 0, TIPO: tipo, COMPETENCIA: competencia(corpo.competencia), COMPETENCIA_FIM: competencia(corpo.competencia_fim) || null, DATA_OPERACAO: texto(corpo.data_operacao) || null,
		PARTICIPANTE_TIPO: null, PARTICIPANTE: null, CNPJ: null, DESCRICAO: texto(corpo.descricao), DOCUMENTO: texto(corpo.documento) || null, VALOR: r2(valor(corpo.valor)), VALOR_EXCLUIDO: r2(valor(corpo.valor_excluido)), CST: null,
		BASE_PIS: 0, ALIQUOTA_PIS: 0, VALOR_PIS: 0, BASE_COFINS: 0, ALIQUOTA_COFINS: 0, VALOR_COFINS: 0, NATUREZA_CREDITO: null, NATUREZA_RECEITA: null, RECEITA_BRUTA: 'N', CUMULATIVO: 'N', IMPORTADO: 'N', BEM: null, UTILIZACAO: null,
		MES_AQUISICAO: null, PARCELAS: null, NATUREZA_RETENCAO: null, CODIGO_RECEITA: null, ORIGEM_DEDUCAO: null, SINAL: null, CODIGO_AJUSTE: null, CODIGO_APURACAO: null, COMPETENCIA_CREDITO: null, FORMA_USO: null, CONTA: Number(corpo.conta) || null,
	};
	if (!l.FILIAL) erros.push('Escolha a empresa.');
	if (!l.COMPETENCIA) erros.push('Informe o mês.');
	if (!l.DESCRICAO || l.DESCRICAO.length > 255) erros.push('Informe a descrição (até 255 caracteres).');
	if (l.DOCUMENTO && l.DOCUMENTO.length > 60) erros.push('O documento tem até 60 caracteres.');
	if (!(l.VALOR >= 0) || !(l.VALOR_EXCLUIDO >= 0) || l.VALOR_EXCLUIDO > l.VALOR) erros.push('A parte sem crédito não pode passar do valor.');
	if (['OUTRA_OPERACAO', 'DEPRECIACAO', 'AQUISICAO_IMOBILIZADO'].includes(tipo)) {
		if (l.COMPETENCIA_FIM && l.COMPETENCIA && l.COMPETENCIA_FIM < l.COMPETENCIA) erros.push('O último mês não pode ser antes do primeiro.');
	} else l.COMPETENCIA_FIM = null;
	if (l.DATA_OPERACAO) {
		if (!dataValida(l.DATA_OPERACAO)) erros.push('Data inválida.');
		else if (l.COMPETENCIA && competencia(l.DATA_OPERACAO) > l.COMPETENCIA) erros.push(`A data não pode ser depois de ${mesBr(l.COMPETENCIA)}.`);
	}
	LEITORES[tipo](corpo, l, erros);
	if (l.COMPETENCIA_FIM === l.COMPETENCIA) l.COMPETENCIA_FIM = null;
	if (l.COMPETENCIA_FIM) l.DATA_OPERACAO = null; // o que se repete usa o último dia de cada mês
	return { linha: l, erros: [...new Set(erros)] };
}

async function conferirCadastros(l, erros, transaction) {
	if (l.PARTICIPANTE) {
		const [p] = await b.consultar(`SELECT CODIGO FROM ${PUB()}.${l.PARTICIPANTE_TIPO === 'CLIENTE' ? 'cad_clie' : 'cad_forn'} WHERE CODIGO = :codigo`, { codigo: l.PARTICIPANTE }, transaction);
		if (!p) erros.push(`${l.PARTICIPANTE_TIPO === 'CLIENTE' ? 'Cliente' : 'Fornecedor'} ${l.PARTICIPANTE} não encontrado.`);
	}
	if (l.CONTA) erros.push(...await conferirContas([l.CONTA], transaction));
}

const paraLog = (l) => Object.fromEntries(COLUNAS.map((c) => [c, /^(VALOR|BASE)/.test(c) ? br(n(l[c])) : c === 'TIPO' ? TIPOS[l[c]] : /COMPETENCIA|MES_/.test(c) && l[c] ? mesBr(l[c]) : /^ALIQUOTA/.test(c) ? n(l[c]) : l[c] ?? '']));

async function preparar(req, corpo) {
	const { linha, erros } = lerLancamento(corpo);
	if (!linha || erros.length) throw invalido(erros.join(' '));
	const { raiz } = await raizLiberada(req, linha.FILIAL);
	await conferirCadastros(linha, erros);
	if (erros.length) throw invalido(erros.join(' '));
	return { RAIZ_CNPJ: raiz, ...linha };
}

/** Nenhuma empresa do CNPJ pode estar com esses meses fechados: o arquivo é um só. periodos: [{ inicio, fim }]. */
const exigirAberto = (empresas, periodos, acao, transaction) => trava.exigirAberto(empresas.flatMap((filial) => periodos.map((p) => ({ filial, ...p }))), acao, (m) => new ErroSpedContrib('em_uso', m), transaction);
const mesesDo = (l) => ({ inicio: l.COMPETENCIA, fim: l.COMPETENCIA_FIM || l.COMPETENCIA });

/** Meses que a alteração muda: todos os do lançamento ou, se só mudou até quando ele se repete, os que entraram ou saíram. */
function mesesAlterados(atual, novo) {
	const igual = COLUNAS.filter((c) => c !== 'COMPETENCIA_FIM').every((c) => (atual[c] == null && novo[c] == null) || String(atual[c] ?? '') === String(novo[c] ?? '') || (typeof novo[c] === 'number' && n(atual[c]) === novo[c]));
	const [a, d] = [mesesDo(atual), mesesDo(novo)];
	if (!igual) return [a, d];
	if (a.fim === d.fim) return [];
	const [menor, maior] = [a.fim, d.fim].sort();
	return [{ inicio: somarMeses(menor, 1), fim: maior }];
}

async function incluirLancamento(req, corpo) {
	const linha = await preparar(req, corpo);
	await exigirAberto((await raizLiberada(req, linha.FILIAL)).filiais, [mesesDo(linha)], 'incluir o lançamento');
	const id = await inserirLinha('sped_contrib_lancamento', { ...linha, ID_USUARIO: usuario(req), DATA_INCLUSAO: new Date() });
	await registrar(req, 'sped_contrib_lancamento', 'Lançamento do SPED PIS/COFINS', id, null, paraLog(linha), ROTULOS);
	return { id };
}

async function buscar(req, id, transaction) {
	const datas = informados.DATAS.map((c) => `DATE_FORMAT(l.${c}, '%Y-%m-%d') ${c}`).join(', ');
	const [l] = Number(id) > 0 ? await b.consultar(`SELECT l.*, ${datas} FROM ${PRI()}.sped_contrib_lancamento l WHERE l.ID = :id${transaction ? ' FOR UPDATE' : ''}`, { id: Number(id) }, transaction) : [];
	if (!l || !(await filiais.liberada(req, Number(l.FILIAL)))) throw new ErroSpedContrib('nao_encontrado', 'Lançamento não encontrado ou de empresa não liberada para você.');
	return l;
}

async function alterarLancamento(req, id, corpo) {
	const atual = await buscar(req, id);
	const { filiais: empresas } = await raizLiberada(req, atual.FILIAL);
	const novo = await preparar(req, { ...corpo, tipo: atual.TIPO });
	if (novo.RAIZ_CNPJ !== atual.RAIZ_CNPJ) throw invalido('O lançamento não pode mudar para uma empresa de outro CNPJ.');
	await exigirAberto(empresas, mesesAlterados(atual, novo), 'alterar o lançamento');
	await b.executar(`UPDATE ${PRI()}.sped_contrib_lancamento SET ${Object.keys(novo).map((k) => `${k} = :${k}`).join(', ')}, ID_USUARIO = :usuario, DATA_ALTERACAO = :agora WHERE ID = :id`, { ...novo, usuario: usuario(req), agora: new Date(), id: Number(id) });
	await registrar(req, 'sped_contrib_lancamento', 'Lançamento do SPED PIS/COFINS', Number(id), paraLog(atual), paraLog(novo), ROTULOS);
	return { id: Number(id) };
}

/** Exclui os lançamentos escolhidos, todos ou nenhum. */
async function excluirLancamentos(req, codigos) {
	const ids = [...new Set((Array.isArray(codigos) ? codigos : [codigos]).map(Number).filter((x) => x > 0))];
	if (!ids.length) throw invalido('Escolha os lançamentos.');
	const linhas = await b.emTransacao(null, async (transaction) => {
		const l = [];
		for (const id of ids) l.push(await buscar(req, id, transaction));
		for (const f of new Set(l.map((x) => Number(x.FILIAL)))) {
			const { filiais: empresas } = await raizLiberada(req, f);
			await exigirAberto(empresas, l.filter((x) => Number(x.FILIAL) === f).map(mesesDo), 'excluir os lançamentos', transaction);
		}
		await b.executar(`DELETE FROM ${PRI()}.sped_contrib_lancamento WHERE ID IN (:ids)`, { ids }, transaction);
		return l;
	});
	for (const l of linhas) await registrar(req, 'sped_contrib_lancamento', 'Lançamento do SPED PIS/COFINS', Number(l.ID), paraLog(l), null, ROTULOS);
	return { excluidos: linhas.length };
}

/* ------------------------------------------------------------------ saldo dos créditos */

const paraSaldo = (s) => ({ COMPETENCIA_ORIGEM: s.origem, TRIBUTO: s.tributo, CODIGO_CREDITO: s.codigo, VALOR_APURADO: r2(s.apurado), VALOR_DESCONTADO: r2(s.descontado), VALOR_RESSARCIDO: r2(s.ressarcido), VALOR_COMPENSADO: r2(s.compensado), VALOR_OUTROS_USOS: r2(s.outros), SALDO: r2(s.saldo) });

/**
 * Saldo inicial: o que sobrou até o mês anterior ao primeiro arquivo do SAX Web. linhas = [{ origem 'AAAA-MM', tributo, codigo, apurado, descontado,
 * ressarcido, compensado, outros }]; o saldo é a conta. Lista vazia = sem saldo. Não muda depois de um arquivo fechado.
 */
async function gravarSaldoInicial(req, filial, mes, linhas) {
	const { raiz, matriz, filiais: empresas } = await raizLiberada(req, filial);
	const erros = [];
	const fechado = competencia(mes);
	if (!fechado) throw invalido('Informe o mês do saldo inicial.');
	const saldos = (Array.isArray(linhas) ? linhas : []).map((x, i) => {
		const s = { origem: competencia(x.origem), tributo: texto(x.tributo).toUpperCase(), codigo: texto(x.codigo) };
		for (const c of ['apurado', 'descontado', 'ressarcido', 'compensado', 'outros']) s[c] = r2(valor(x[c]));
		s.saldo = r2(s.apurado - s.descontado - s.ressarcido - s.compensado - s.outros);
		const onde = `Linha ${i + 1}`;
		if (!s.origem) erros.push(`${onde}: informe o mês do crédito.`);
		else if (s.origem > fechado) erros.push(`${onde}: o mês do crédito é depois do saldo inicial (${mesBr(fechado)}).`);
		if (!['PIS', 'COFINS'].includes(s.tributo)) erros.push(`${onde}: escolha PIS ou COFINS.`);
		if (!T.CODIGO_CREDITO.test(s.codigo)) erros.push(`${onde}: informe o código do tipo de crédito (ex.: 101).`);
		if (['apurado', 'descontado', 'ressarcido', 'compensado', 'outros'].some((c) => !(s[c] >= 0))) erros.push(`${onde}: os valores não podem ser negativos.`);
		else if (!(s.saldo > 0)) erros.push(`${onde}: o que já foi usado é igual ou maior que o crédito, então não há saldo.`);
		return s;
	});
	const chave = (s) => `${s.tributo} ${s.codigo} de ${s.origem ? mesBr(s.origem) : ''}`;
	const chaves = saldos.map(chave);
	for (const c of new Set(chaves.filter((x, i) => chaves.indexOf(x) !== i))) erros.push(`Repetido na lista: ${c}.`);
	if (erros.length) throw invalido(erros.join(' '));
	const antes = await b.emTransacao(null, async (transaction) => {
		// O saldo inicial muda o crédito de todos os meses seguintes
		await exigirAberto(empresas, [{ inicio: somarMeses(fechado, 1), fim: '2099-12-01' }], 'mudar o saldo inicial', transaction);
		const atuais = await b.consultar(`SELECT *, DATE_FORMAT(COMPETENCIA_ORIGEM, '%Y-%m-%d') ORIGEM_ISO FROM ${PRI()}.sped_contrib_credito WHERE RAIZ_CNPJ = :raiz FOR UPDATE`, { raiz }, transaction);
		if (atuais.some((x) => x.ORIGEM === 'ARQUIVO')) throw new ErroSpedContrib('em_uso', 'Já há arquivo do SPED PIS/COFINS fechado: o saldo inicial não pode mais mudar. Use um ajuste do crédito.');
		await b.executar(`DELETE FROM ${PRI()}.sped_contrib_credito WHERE RAIZ_CNPJ = :raiz AND ORIGEM = 'SALDO_INICIAL'`, { raiz }, transaction);
		await inserirSaldos({ raiz, competencia: fechado, origem: 'SALDO_INICIAL', idUsuario: usuario(req) }, saldos, transaction);
		return atuais.filter((x) => n(x.SALDO) > 0).map((x) => ({ origem: x.ORIGEM_ISO, tributo: x.TRIBUTO, codigo: x.CODIGO_CREDITO, saldo: n(x.SALDO) }));
	});
	const descrever = (l) => Object.fromEntries(l.map((s) => [chave(s), br(s.saldo)]));
	const [a, d] = [descrever(antes), descrever(saldos)];
	await registrar(req, 'sped_contrib_credito', 'Saldo inicial do SPED PIS/COFINS', matriz, antes.length ? a : null, { MES: mesBr(fechado), ...d }, { MES: 'Mês do saldo inicial', ...Object.fromEntries(Object.keys({ ...a, ...d }).map((k) => [k, k])) });
	return { total: saldos.length };
}

/** Grava as linhas do mês; sem nenhuma, grava uma zerada, que marca o mês como fechado. */
async function inserirSaldos({ raiz, competencia: mes, origem, idGeracao = null, idUsuario = null }, saldos, transaction) {
	const lista = saldos.length ? saldos : [{ origem: mes, tributo: 'PIS', codigo: '101' }];
	for (const s of lista) await inserirLinha('sped_contrib_credito', { RAIZ_CNPJ: raiz, COMPETENCIA_ARQUIVO: mes, ORIGEM: origem, ...paraSaldo(s), ID_GERACAO: idGeracao, ID_USUARIO: idUsuario, DATA_INCLUSAO: new Date() }, transaction);
}

/**
 * Fecha o saldo do mês com o do arquivo gerado (motor.gerar -> saldos). Gerar de novo o mês troca as linhas dele e devolve em
 * `regerar` o primeiro mês posterior já fechado, que partiu do saldo antigo e precisa ser gerado de novo. Chamada pela geração (entrega 3), na transação dela.
 */
async function fecharSaldos({ raiz, competencia: mes, idGeracao, idUsuario }, saldos, transaction) {
	const [inicial] = await b.consultar(`SELECT DATE_FORMAT(MAX(COMPETENCIA_ARQUIVO), '%Y-%m-%d') mes FROM ${PRI()}.sped_contrib_credito WHERE RAIZ_CNPJ = :raiz AND ORIGEM = 'SALDO_INICIAL'`, { raiz }, transaction);
	if (inicial && inicial.mes && inicial.mes >= mes) throw invalido(`O saldo inicial dos créditos é de ${mesBr(inicial.mes)}: só dá para fechar arquivos dos meses seguintes.`);
	const [depois] = await b.consultar(`SELECT DATE_FORMAT(MIN(COMPETENCIA_ARQUIVO), '%Y-%m-%d') mes FROM ${PRI()}.sped_contrib_credito WHERE RAIZ_CNPJ = :raiz AND COMPETENCIA_ARQUIVO > :mes`, { raiz, mes }, transaction);
	await b.executar(`DELETE FROM ${PRI()}.sped_contrib_credito WHERE RAIZ_CNPJ = :raiz AND COMPETENCIA_ARQUIVO = :mes AND ORIGEM = 'ARQUIVO'`, { raiz, mes }, transaction);
	await inserirSaldos({ raiz, competencia: mes, origem: 'ARQUIVO', idGeracao, idUsuario }, saldos, transaction);
	return { regerar: depois && depois.mes ? depois.mes : null };
}

module.exports = { ErroSpedContrib, TIPOS, ROTULOS, raizLiberada, gravarContas, gravarNaturezas, lerLancamento, incluirLancamento, alterarLancamento, excluirLancamentos, gravarSaldoInicial, fecharSaldos, competencia, mesesAlterados };
