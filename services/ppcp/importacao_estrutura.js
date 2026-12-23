const { QueryTypes } = require('sequelize');
const dbProducao = require('../../databases/sq_producao');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const estoque = require('../estoque/movimento');
const roteiros = require('./roteiro');
const { gtinValido } = require('./importacao_parametros');

/*
 * PPCP > Importador de estruturas: a planilha da engenharia vira produtos, estruturas (com_prod) e roteiros.
 *
 *   planejar(dados)          lê tudo e diz o que a importação fará (usado pela revisão da tela e, de novo, na gravação)
 *   gravar(plano, tx, req)   aplica o plano inteiro numa transação só; devolve o que entra na auditoria
 *
 * dados = { pedido, produto, itens: [{ code, name, unit, qty, codigo_sax, codigo, material, marca, peso, is_cor,
 *           codigo_cor_original, operacoes: [{ name, cod_celula_ter, tempo, recurso }] }] }
 * (a API anterior mandava `etapas_adicionais` no lugar de `operacoes`; continua aceita)
 *
 * Regras:
 *   - a linha 1 é sempre o produto do pedido, mesmo com outro código na planilha (vira aviso, não produto novo);
 *   - o componente é procurado pela identificação 1 (código original), código do fabricante, código do cadastro,
 *     identificação 2 (outro código) e referências, nesta ordem; o código escolhido em COD_PROD_PRODUCAO vem antes.
 *     Código repetido no cadastro usa o produto ativo de menor código, com aviso;
 *   - o produto novo segue os parâmetros do cadastro de produtos (dados.regras, de importacao_parametros.js): nível,
 *     M.P.T., código de barras repetido e GTIN;
 *   - a quantidade é gravada inteira (até 7 casas); passar das casas da empresa ou da unidade não fracionável só avisa;
 *   - produto novo só com a unidade cadastrada e com grupo, subgrupo, marca, categoria e classificação fiscal para usar;
 *   - etapa nova só com célula e recurso ativos; a etapa que já está no roteiro continua como está;
 *   - unidade MM num produto cadastrado em metro é convertida (/1000); outra unidade diferente do cadastro impede a gravação;
 *   - o mesmo produto em várias linhas tem uma estrutura e um roteiro só: vale a primeira linha, com aviso se diferem;
 *   - a estrutura substituída mantém as linhas dos componentes que continuam (perda, setor e colunas dos módulos) e as
 *     de origem diferente de ESTRUTURA; o custo médio não muda aqui (009.24, no cadastro do produto).
 *
 * A transação é aberta no banco _producao (o roteiro usa as tabelas dele sem o nome do banco); os outros bancos ficam
 * no mesmo servidor e aqui são sempre citados com o nome.
 */

const TEMPO_PADRAO = '00:01:00';
const TIPO_MATERIA_PRIMA = 1;
const TIPO_PRODUTO_ACABADO = 7;
// Sem as regras (chamada sem parâmetros), valem os padrões do cadastro de produtos
const REGRAS_PADRAO = {
	cod_prod_producao: 0, exigir_nivel: false, nivel_padrao: '', niveis: [], mov_saldo_padrao: 'N', usar_desc_padrao: 'N', barras_repetido: true,
	validar_gtin: false, casas_qtde: 7, rotulo_identificacao_1: 'Referência', rotulo_identificacao_2: 'Outro código', peso_unidade: '',
};
const MAX_ITENS = 3000;
const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements = {}, transaction) => dbProducao.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => dbProducao.query(sql, { replacements, transaction });

const texto = (v) => String(v ?? '').trim();
const r7 = (v) => Math.round((Number(v) || 0) * 1e7) / 1e7;
const semAcento = (v) => texto(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
const codigoValido = (c) => /^\d+(\.\d+)*$/.test(c);
const paiDe = (code) => code.split('.').slice(0, -1).join('.');
const numero = (v) => {
	if (typeof v === 'number') return v;
	const t = texto(v);
	if (!t) return 0;
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
};
/**
 * "12 - Corte" -> { codigo: '12', nome: 'Corte' }; sem o hífen, null. O hífen colado só separa um código numérico
 * ("12-Corte"): em "PCP-06" ou "Tubo-20" ele faz parte do texto. Na coluna MATERIAL (solto) separa sempre.
 */
function codigoENome(valor, solto = false) {
	const t = texto(valor);
	const m = (solto ? /^([0-9a-zA-Z]+)\s*-\s*(.*)$/ : /^(?:(\d+)\s*-\s*|([0-9a-zA-Z.\-_/]+)\s+-\s+)(.*)$/).exec(t);
	if (!m) return null;
	return solto ? { codigo: m[1], nome: m[2].trim() } : { codigo: m[1] || m[2], nome: m[3].trim() };
}

/** Tempo da planilha em "hh:mm:ss": "hh:mm", "hh:mm:ss" ou horas em decimal (1,5 = 01:30:00). Vazio = ''; inválido = null. */
function lerTempo(valor) {
	const t = texto(valor);
	if (!t) return '';
	const m = /^(\d{1,3}):([0-5]?\d)(?::([0-5]?\d))?$/.exec(t);
	if (m) return roteiros.hhmmss(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0));
	const horas = numero(t);
	return Number.isNaN(horas) || horas < 0 || horas > 999 ? null : roteiros.hhmmss(horas * 3600);
}

const ehMetro = (u) => ['M', 'MT', 'METRO', 'METROS'].includes(u);
const ehMilimetro = (u) => ['MM', 'MILIMETRO', 'MILIMETROS'].includes(u);
const ehM2 = (u) => ['M2', 'M²', 'METRO QUADRADO', 'METROS QUADRADOS'].includes(u);
const nomesUnidade = (u) => (u ? [u.sigla, u.descricao].map((x) => semAcento(x).toUpperCase()).filter(Boolean) : []);

/**
 * Quantidade na unidade do cadastro do componente. unidade = { sigla, descricao } da unidade de saída, ou null.
 * Devolve { quantidade, unidade } ou { erro }.
 */
function converterUnidade(planilha, quantidade, unidade) {
	const u = texto(planilha).toUpperCase() || 'UN';
	const nomes = nomesUnidade(unidade);
	const sigla = unidade ? texto(unidade.sigla) || u : u;
	if (ehMilimetro(u)) {
		if (nomes.some(ehMetro)) return { quantidade: r7(quantidade / 1000), unidade: sigla };
		if (nomes.some(ehMilimetro)) return { quantidade: r7(quantidade), unidade: sigla };
		return { erro: `a planilha traz a medida em milímetros, mas a unidade do cadastro é ${sigla === u ? 'não informada' : sigla}; use metro (M) ou milímetro (MM) no cadastro do produto` };
	}
	if (ehM2(u)) {
		if (nomes.some(ehM2)) return { quantidade: r7(quantidade), unidade: sigla };
		return { erro: `a planilha traz a medida em metro quadrado, mas a unidade do cadastro é ${nomes.length ? sigla : 'não informada'}; use metro quadrado (M2) no cadastro do produto` };
	}
	return { quantidade: r7(quantidade), unidade: sigla };
}

/** Códigos em que cada linha é procurada, na ordem de prioridade (função pura). */
function lerIdentificacao(item) {
	let nome = texto(item.name);
	let extraido = texto(item.codigo_sax);
	let coluna = texto(item.codigo);
	const material = codigoENome(item.material) || codigoENome(item.material, true);
	if (material && !extraido) extraido = material.codigo;
	const doNome = codigoENome(nome);
	if (doNome) {
		if (!extraido) extraido = doNome.codigo;
		nome = doNome.nome;
	}
	const daColuna = codigoENome(coluna);
	if (daColuna) {
		coluna = daColuna.codigo;
		if (!extraido) extraido = coluna;
		if (!nome) nome = daColuna.nome;
	}
	return { nome: nome || (material ? material.nome : texto(item.material)), extraido, coluna, cor: item.is_cor ? texto(item.codigo_cor_original) : '' };
}

/** Confere as linhas da planilha e monta a lista normalizada, na ordem em que vieram (função pura). */
function normalizar(itens, problemas, avisos) {
	const lista = [];
	const vistos = new Set();
	for (const item of itens) {
		const code = texto(item && item.code);
		if (!codigoValido(code)) { problemas.push(`Posição "${code || 'vazia'}" inválida: use números separados por ponto (1, 1.1, 1.1.2)`); continue; }
		if (vistos.has(code)) { problemas.push(`A posição ${code} aparece mais de uma vez na planilha`); continue; }
		vistos.add(code);
		let quantidade = numero(item.qty);
		if (code !== '1') {
			if (Number.isNaN(quantidade) || quantidade < 0) problemas.push(`Posição ${code}: quantidade "${texto(item.qty)}" inválida`);
			else if (!quantidade) { avisos.push(`Posição ${code}: sem quantidade na planilha; será gravada com 1`); quantidade = 1; }
		}
		const operacoes = Array.isArray(item.operacoes) ? item.operacoes : (Array.isArray(item.etapas_adicionais) ? item.etapas_adicionais : []);
		lista.push({ ...lerIdentificacao(item), code, quantidade, unidade: texto(item.unit) || 'UN', marca: texto(item.marca), peso: numero(item.peso) || 0, operacoes });
	}
	for (const i of lista) {
		if (i.code === '1') continue;
		const pai = paiDe(i.code);
		if (!pai) problemas.push(`Posição ${i.code}: só a linha 1 pode ficar no primeiro nível (é o produto do pedido)`);
		else if (pai !== '1' && !vistos.has(pai)) problemas.push(`Posição ${i.code}: falta a linha ${pai}, à qual ela pertence`);
	}
	return lista;
}

/** Produtos por código, com os ativos primeiro: código (minúsculo) -> [produtos]. */
const porChave = (linhas, campo) => {
	const mapa = new Map();
	for (const l of [...linhas].sort((a, b) => (a.ativo === 'N') - (b.ativo === 'N'))) {
		const chave = texto(l[campo]).toLowerCase();
		if (chave) mapa.set(chave, [...(mapa.get(chave) || []), l]);
	}
	return mapa;
};

/** Código do cadastro digitado na planilha: o número ou o código codificado que as telas mostram. */
function chavePrimaria(valor) {
	if (!valor) return 0;
	const n = /^\d+$/.test(valor) ? Number(valor) : Number(helper.verificarDecodificarPk(valor));
	return Number.isInteger(n) && n > 0 && n < 2147483648 ? n : 0;
}

const SELECT_PRODUTO = () => `SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, TRIM(p.NUM_ORIGINAL) num_original, TRIM(p.NUM_FABRICANTE) num_fabricante,
	TRIM(COALESCE(p.OUTRO_COD, '')) outro_cod, COALESCE(p.ATIVO, 'S') ativo, u.SIGLA sigla, u.FRACIONAVEL fracionavel, u.DESCRICAO unidade_descricao
	FROM ${PUB()}.cad_prod p
	LEFT JOIN ${PUB()}.unid_prod u ON u.CODIGO = (SELECT u2.CODIGO FROM ${PUB()}.unid_prod u2 WHERE u2.PRODUTO = p.CODIGO AND u2.PADR_SAI = 'S' ORDER BY u2.ITEM LIMIT 1)`;

/** Referências do produto (cad_prod_referencia): [{ codigo, referencia }]. Base antiga pode não ter a tabela. */
async function referencias(onde, replacements, transaction) {
	try {
		return await consultar(`SELECT LIG_COD_PRODUTO codigo, TRIM(REFERENCIA) referencia FROM ${PUB()}.cad_prod_referencia WHERE ${onde}`, replacements, transaction);
	} catch (erro) {
		if (((erro && (erro.original || erro.parent)) || {}).code === 'ER_NO_SUCH_TABLE') return [];
		throw erro;
	}
}

/**
 * Liga cada linha ao produto do cadastro, com as buscas em lote. preferido = COD_PROD_PRODUCAO: 1 código do fabricante,
 * 2 identificação 1, 3 identificação 2, 4 referência (procurado antes dos outros); 0 mantém a ordem do importador.
 */
async function localizar(lista, avisos, preferido, transaction) {
	const textos = [...new Set(lista.flatMap((i) => [i.cor, i.extraido, i.coluna]).filter(Boolean))];
	if (!textos.length) return new Map();
	const pks = [...new Set(textos.map(chavePrimaria).filter(Boolean))];
	const buscar = (onde, r) => consultar(`${SELECT_PRODUTO()} WHERE ${onde} ORDER BY p.CODIGO`, r, transaction);
	const [originais, fabricantes, codigos, outros, refs] = await Promise.all([
		buscar('p.NUM_ORIGINAL IN (:textos)', { textos }), buscar('p.NUM_FABRICANTE IN (:textos)', { textos }), pks.length ? buscar('p.CODIGO IN (:pks)', { pks }) : [],
		buscar('p.OUTRO_COD IN (:textos)', { textos }), referencias('REFERENCIA IN (:textos)', { textos }, transaction),
	]);
	const idsRefs = [...new Set(refs.map((r) => Number(r.codigo)).filter(Boolean))];
	const produtosRefs = new Map((idsRefs.length ? await buscar('p.CODIGO IN (:pks)', { pks: idsRefs }) : []).map((p) => [Number(p.codigo), p]));
	const comReferencia = [...new Map(refs.filter((r) => produtosRefs.has(Number(r.codigo)))
		.map((r) => [`${r.codigo}|${texto(r.referencia).toLowerCase()}`, { ...produtosRefs.get(Number(r.codigo)), referencia: r.referencia }])).values()]
		.sort((a, b) => a.codigo - b.codigo);
	const original = porChave(originais, 'num_original');
	const fabricante = porChave(fabricantes, 'num_fabricante');
	const codigo = new Map(codigos.map((p) => [Number(p.codigo), p]));
	const outro = porChave(outros, 'outro_cod');
	const referencia = porChave(comReferencia, 'referencia');
	const primeiro = { 1: fabricante, 2: original, 3: outro, 4: referencia }[preferido];
	const de = (mapa, valor) => {
		const iguais = (valor && mapa.get(valor.toLowerCase())) || null;
		return iguais && { p: iguais[0], valor, quantos: iguais.length };
	};
	const pk = (valor) => { const p = codigo.get(chavePrimaria(valor)); return p && { p, quantos: 1 }; };
	const achados = new Map();
	for (const i of lista) {
		const em = (mapa) => de(mapa, i.cor) || de(mapa, i.extraido) || de(mapa, i.coluna);
		const achado = (primeiro && em(primeiro)) || de(original, i.cor) || pk(i.cor) || de(original, i.extraido) || de(original, i.coluna)
			|| de(fabricante, i.extraido) || pk(i.extraido) || pk(i.coluna) || em(fabricante) || em(outro) || em(referencia);
		if (!achado) continue;
		achados.set(i.code, achado.p);
		if (achado.quantos > 1 && i.code !== '1') {
			avisos.push(`Posição ${i.code}: o código ${achado.valor} está em ${achado.quantos} produtos do cadastro; será usado ${achado.p.descricao} (código ${texto(helper.verificarCodificarPk(achado.p.codigo))})`);
		}
	}
	return achados;
}

const UNIDADES_IGUAIS = [['UN', 'UND', 'UNID', 'UNIDADE'], ['M', 'MT', 'METRO', 'METROS'], ['MM', 'MILIMETRO', 'MILIMETROS'], ['M2', 'M²', 'METRO QUADRADO', 'METROS QUADRADOS']];

/** Unidade do cadastro para o produto novo: a de mesma sigla ou, sem ela, uma equivalente (UN = UND). Só ativas. */
function acharUnidade(planilha, unidades) {
	const u = semAcento(planilha).toUpperCase();
	const siglas = [u, ...(UNIDADES_IGUAIS.find((g) => g.includes(u)) || [])];
	for (const s of siglas) {
		const iguais = unidades.filter((x) => x.ativo !== 'N' && semAcento(x.sigla).toUpperCase() === s);
		if (iguais.length) return { unidade: iguais[0], quantas: new Set(iguais.map((x) => semAcento(x.descricao))).size };
	}
	return { inativa: unidades.some((x) => siglas.includes(semAcento(x.sigla).toUpperCase())) };
}

/** Confere o que o produto novo precisa do cadastro e guarda a unidade em cada um. */
async function conferirNovos(novos, problemas, avisos, transaction) {
	const [unidades, base] = await Promise.all([
		consultar(`SELECT CODIGO codigo, TRIM(SIGLA) sigla, TRIM(DESCRICAO) descricao, COALESCE(ATIVO, 'S') ativo FROM ${PUB()}.cad_unid ORDER BY CODIGO`, {}, transaction),
		padroes(transaction),
	]);
	const faltam = [['grupo', 'grupo de produtos ativo'], ['subgrupo', 'subgrupo ativo'], ['marca', 'marca ativa'], ['categoria', 'categoria ativa'], ['class_fiscal', 'classificação fiscal']]
		.filter(([campo]) => !Number(base && base[campo])).map(([, nome]) => nome);
	if (faltam.length) problemas.push(`Para criar os produtos novos, cadastre antes: ${faltam.join(', ')}`);
	for (const n of novos) {
		const { unidade, quantas, inativa } = acharUnidade(n.unidade, unidades);
		if (!unidade) {
			problemas.push(`Posição ${n.code}, ${n.descricao}: a unidade ${n.unidade} ${inativa ? 'está inativa; ative' : 'não está cadastrada; inclua'} em Cadastros > Unidades de medida ou troque a unidade na planilha`);
			continue;
		}
		if (quantas > 1) avisos.push(`Posição ${n.code}, ${n.descricao}: há ${quantas} unidades ativas com a sigla ${unidade.sigla}; será usada ${unidade.descricao}`);
		n.unidade_id = Number(unidade.codigo);
		n.unidade = unidade.sigla;
	}
}

/**
 * Aplica os parâmetros do cadastro de produtos nos produtos novos: tipo, nível, M.P.T., desconto, GTIN e código de barras
 * repetido. Os códigos dos produtos novos não existem no cadastro (senão a linha teria achado o produto): a repetição
 * só pode acontecer entre eles.
 */
function aplicarRegras(novos, fabricados, regras, problemas, avisos) {
	const onde = (lista) => `${lista.length === 1 ? 'Posição' : 'Posições'} ${lista.map((n) => n.code).join(', ')}`;
	const semGtin = [];
	for (const n of novos) {
		n.tipo = fabricados.has(n.chave) ? TIPO_PRODUTO_ACABADO : TIPO_MATERIA_PRIMA;
		n.nivel = regras.nivel_padrao;
		n.mov_saldo = regras.mov_saldo_padrao;
		n.usar_desc = regras.usar_desc_padrao;
		n.outro_cod = '';
		n.sem_gtin = 'S';
		if (!regras.validar_gtin || !n.num_fabricante) continue;
		if (gtinValido(n.num_fabricante)) { n.sem_gtin = 'N'; continue; }
		if (n.num_fabricante.toLowerCase() !== n.num_original.toLowerCase()) n.outro_cod = n.num_fabricante;
		n.num_fabricante = '';
		if (n.outro_cod) semGtin.push(n);
	}
	if (semGtin.length) avisos.push(`${onde(semGtin)}: o código não é um GTIN válido e o código de barras vai para a NF-e desta empresa; será gravado em ${regras.rotulo_identificacao_2}`);
	if (novos.length && regras.exigir_nivel && regras.niveis.length) avisos.push('Os produtos novos serão criados sem o nível, que é obrigatório no cadastro: escolha o nível ao completar o cadastro de cada um');
	const porBarras = new Map();
	for (const n of novos) if (n.num_fabricante) porBarras.set(n.num_fabricante.toLowerCase(), [...(porBarras.get(n.num_fabricante.toLowerCase()) || []), n]);
	for (const iguais of porBarras.values()) {
		if (iguais.length < 2) continue;
		if (regras.barras_repetido) avisos.push(`${onde(iguais)}: produtos novos com o mesmo código de barras (${iguais[0].num_fabricante})`);
		else problemas.push(`${onde(iguais)}: produtos novos com o mesmo código de barras (${iguais[0].num_fabricante}), e o parâmetro "Permitir código de barras repetido" está em Não`);
	}
}

const qtdTexto = (v) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 7 });
/** Avisa as quantidades com mais casas do que a empresa ou a unidade usam (gravadas sem arredondar). */
function conferirCasas(linhas, casas, avisos) {
	const alemDe = (n) => (l) => Math.abs(l.quantidade - Number(l.quantidade.toFixed(n))) > 1e-9;
	const componentes = linhas.filter((l) => l.code !== '1');
	const citar = (lista) => `${lista.slice(0, 5).map((l) => `${l.code} (${qtdTexto(l.quantidade)} ${l.unidade})`).join(', ')}${lista.length > 5 ? ` e mais ${lista.length - 5}` : ''}`;
	const inteiras = componentes.filter((l) => l.fracionavel === 'N' && alemDe(0)(l));
	if (inteiras.length) avisos.push(`Quantidade com casas decimais em unidade não fracionável: ${citar(inteiras)}. Confira a quantidade ou a unidade no cadastro do produto`);
	const demais = componentes.filter((l) => l.fracionavel !== 'N' && alemDe(casas)(l));
	if (demais.length) avisos.push(`Quantidade com mais de ${casas} ${casas === 1 ? 'casa decimal' : 'casas decimais'}, o usado nesta empresa: ${citar(demais)}. Será gravada sem arredondar`);
}

/** Operações da linha com a célula, o recurso e o tempo conferidos nos cadastros. */
function lerOperacoes(item, cadastros, problemas, avisos) {
	const lista = [];
	const celulasAtivas = cadastros.celulas.filter((c) => c.ativo !== 'N');
	const recursosAtivos = cadastros.recursos.filter((r) => r.ativo !== 'N');
	const celulaAtiva = (codigo) => celulasAtivas.some((c) => Number(c.codigo) === Number(codigo));
	for (const op of item.operacoes) {
		const bruto = texto(typeof op === 'object' && op ? op.name : op);
		if (!bruto) continue;
		const partes = /^(\d+)\s*-\s*(.*)$/.exec(bruto);
		const nome = (partes && partes[2] ? partes[2] : bruto).slice(0, 100);
		const rotulo = `Posição ${item.code}, operação "${nome}"`;
		const tempo = lerTempo(op && op.tempo);
		if (tempo === null) problemas.push(`${rotulo}: tempo "${texto(op.tempo)}" inválido; informe em horas (1,5) ou hh:mm`);

		const nomeRecurso = texto(op && op.recurso);
		let recurso = null;
		if (nomeRecurso) {
			const separado = codigoENome(nomeRecurso);
			const achar = (lista2) => lista2.find((r) => String(r.codigo) === nomeRecurso || semAcento(r.nome) === semAcento(nomeRecurso))
				|| (separado && lista2.find((r) => String(r.codigo) === separado.codigo)) || null;
			recurso = achar(recursosAtivos) || achar(cadastros.recursos);
			if (!recurso) avisos.push(`${rotulo}: recurso "${nomeRecurso}" não encontrado no cadastro; será usado o primeiro recurso ativo`);
		}
		// Célula: o número da planilha ("12 - Corte"); sem ele, a da máquina do recurso, a de mesmo nome ou a primeira
		const informada = partes ? Number(partes[1]) : Number(op && op.cod_celula_ter) || 0;
		let celula = informada;
		if (informada && !cadastros.celulas.some((c) => Number(c.codigo) === informada)) problemas.push(`${rotulo}: a célula de trabalho ${informada} não está cadastrada`);
		if (!informada) {
			const daMaquina = recurso && celulaAtiva(recurso.celula) ? recurso.celula : 0;
			const mesmoNome = celulasAtivas.find((c) => semAcento(c.nome) === semAcento(nome));
			celula = Number(daMaquina || (mesmoNome && mesmoNome.codigo) || (celulasAtivas[0] && celulasAtivas[0].codigo)) || 0;
			if (!celula) problemas.push(`${rotulo}: não há célula de trabalho ativa; cadastre em PPCP > Cadastros > Células de trabalho`);
			else if (!daMaquina && !mesmoNome) avisos.push(`${rotulo}: sem célula de trabalho na planilha; será usada a primeira ativa`);
		}
		const codigoRecurso = Number(recurso && recurso.codigo) || Number(recursosAtivos[0] && recursosAtivos[0].codigo) || 0;
		if (!codigoRecurso) problemas.push(`${rotulo}: não há recurso ativo; cadastre em PPCP > Cadastros > Recursos`);
		lista.push({
			descricao: nome, celula, recurso: codigoRecurso,
			tempo: tempo || TEMPO_PADRAO, semTempo: !tempo,
		});
	}
	return lista;
}

/** O produto está abaixo dele mesmo, nas estruturas novas ou nas já gravadas? Devolve o caminho de produtos ou null. */
async function acharCiclo(estruturas, transaction) {
	const filhos = new Map(estruturas.map((e) => [e.chave, e.linhas.map((l) => l.chave)]));
	let abrir = [...new Set([...filhos.values()].flat())].filter((c) => !filhos.has(c) && typeof c === 'number');
	for (let nivel = 0; abrir.length && nivel < 20; nivel += 1) {
		const linhas = await consultar(`SELECT PRODUTO p, SUBPRODUTO s FROM ${PUB()}.com_prod WHERE PRODUTO IN (:abrir)`, { abrir }, transaction);
		abrir.forEach((c) => filhos.set(c, []));
		linhas.forEach((l) => filhos.get(Number(l.p)).push(Number(l.s)));
		abrir = [...new Set(linhas.map((l) => Number(l.s)))].filter((c) => !filhos.has(c));
	}
	const prontos = new Set();
	const visitar = (c, caminho) => {
		if (caminho.includes(c)) return [...caminho.slice(caminho.indexOf(c)), c];
		if (prontos.has(c)) return null;
		for (const f of filhos.get(c) || []) {
			const achou = visitar(f, [...caminho, c]);
			if (achou) return achou;
		}
		prontos.add(c);
		return null;
	};
	for (const e of estruturas) {
		const achou = visitar(e.chave, []);
		if (achou) return achou;
	}
	return null;
}

const assinatura = (linhas) => JSON.stringify(linhas);

/** Lê a planilha contra o cadastro e devolve o plano completo da importação, sem gravar nada. */
async function planejar({ pedido, produto, itens, filial = '', regras: informadas = {} }, transaction) {
	const regras = { ...REGRAS_PADRAO, ...informadas };
	const problemas = [];
	const avisos = [];
	const vazio = { problemas, avisos, linhas: [], novos: [], estruturas: [], roteiros: [] };
	if (!Array.isArray(itens) || !itens.length) { problemas.push('A planilha não tem nenhuma linha de estrutura'); return vazio; }
	if (itens.length > MAX_ITENS) { problemas.push(`A planilha tem ${itens.length} linhas; o limite é de ${MAX_ITENS} por importação`); return vazio; }

	const [doPedido] = await consultar(`SELECT o.CODIGO codigo, o.ID_INTERNA numero, COALESCE(o.SITUACAO, '') situacao,
			EXISTS (SELECT 1 FROM ${PRI()}.pro_orca i WHERE i.ORCAMENTO = o.CODIGO AND i.PRODUTO = :produto) tem
		FROM ${PRI()}.cad_orca o WHERE o.CODIGO = :pedido${filial}`, { pedido, produto }, transaction);
	if (!doPedido) problemas.push('Pedido não encontrado');
	else if (['CA', 'RE'].includes(doPedido.situacao)) problemas.push('O pedido está cancelado ou recusado; escolha outro pedido');
	else if (!Number(doPedido.tem)) problemas.push('O produto escolhido não está neste pedido');
	const [raiz] = await consultar(`${SELECT_PRODUTO()} WHERE p.CODIGO = :produto`, { produto }, transaction);
	if (!raiz) problemas.push('Produto do pedido não encontrado no cadastro');
	if (problemas.length) return vazio;

	const lista = normalizar(itens, problemas, avisos);
	const [celulaComAtivo, recursoComAtivo] = await Promise.all([roteiros.temColuna('celulas_trab', 'ATIVO'), roteiros.temColuna('recursos', 'ATIVO')]);
	const [achados, refsRaiz, celulas, recursos] = await Promise.all([
		localizar(lista, avisos, regras.cod_prod_producao, transaction),
		referencias('LIG_COD_PRODUTO = :produto', { produto }, transaction),
		consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, ${celulaComAtivo ? 'ATIVO' : "'S'"} ativo FROM celulas_trab ORDER BY CODIGO`, {}, transaction),
		// Só o recurso do tipo máquina tem célula: no tipo operador, COD_TIPO é o código do operador
		consultar(`SELECT r.CODIGO codigo, TRIM(r.NOME) nome, m.CELULA_TRAB celula, ${recursoComAtivo ? 'r.ATIVO' : "'S'"} ativo FROM recursos r
			LEFT JOIN maquinas m ON m.CODIGO = r.COD_TIPO AND r.TIPO = 'M' ORDER BY r.CODIGO`, {}, transaction),
	]);
	const cadastros = { celulas, recursos };

	const linha1 = lista.find((i) => i.code === '1');
	if (linha1) {
		const informado = [linha1.coluna, linha1.extraido].filter(Boolean);
		const dele = [raiz.num_original, raiz.num_fabricante, raiz.outro_cod, ...refsRaiz.map((r) => r.referencia), String(raiz.codigo), texto(helper.verificarCodificarPk(raiz.codigo))].map((v) => texto(v).toLowerCase());
		if (informado.length && !informado.some((c) => dele.includes(c.toLowerCase()) || (chavePrimaria(c) === Number(raiz.codigo)))) {
			avisos.push(`A linha 1 da planilha tem o código ${informado[0]}, diferente do produto do pedido (${raiz.descricao}). A estrutura será gravada no produto do pedido; confira se a planilha é a certa`);
		}
	}

	// Produto de cada linha: o do cadastro (número) ou o novo ("novo:<posição>"; o mesmo código em outra linha é o mesmo novo)
	const novos = [];
	const novoPorCodigo = new Map();
	const linhas = [];
	const porCode = new Map([['1', { chave: Number(raiz.codigo), descricao: raiz.descricao }]]);
	for (const i of lista) {
		const existente = i.code === '1' ? raiz : achados.get(i.code);
		let chave;
		let descricao;
		let unidade = i.unidade;
		let quantidade = i.quantidade;
		if (existente) {
			chave = Number(existente.codigo);
			descricao = existente.descricao;
			if (i.code !== '1') {
				const c = converterUnidade(i.unidade, i.quantidade, existente.sigla || existente.unidade_descricao ? { sigla: existente.sigla, descricao: existente.unidade_descricao } : null);
				if (c.erro) problemas.push(`Posição ${i.code}, ${descricao}: ${c.erro}`);
				else ({ quantidade, unidade } = c);
				if (existente.ativo === 'N') avisos.push(`Posição ${i.code}: o produto ${descricao} está inativo`);
			} else unidade = texto(existente.sigla) || unidade;
		} else {
			const codigo = (i.cor || i.coluna || i.extraido).toLowerCase();
			let novo = codigo ? novoPorCodigo.get(codigo) : null;
			if (!novo) {
				novo = {
					chave: `novo:${i.code}`, code: i.code, descricao: (i.nome || 'Produto sem descrição').slice(0, 150), num_original: i.coluna.slice(0, 80),
					num_fabricante: i.extraido.slice(0, 80), unidade: ehM2(i.unidade.toUpperCase()) ? 'M2' : i.unidade, peso: i.peso, marca: i.marca,
				};
				novos.push(novo);
				if (codigo) novoPorCodigo.set(codigo, novo);
				else avisos.push(`Posição ${i.code}, ${novo.descricao}: sem código na planilha; um produto novo será criado a cada importação`);
				if (!i.nome) avisos.push(`Posição ${i.code}: sem descrição na planilha; o produto será criado como "Produto sem descrição"`);
			}
			chave = novo.chave;
			descricao = novo.descricao;
		}
		porCode.set(i.code, { chave, descricao });
		linhas.push({ code: i.code, chave, descricao, novo: !existente, quantidade, unidade, codigo: existente ? Number(existente.codigo) : 0, num_original: existente ? texto(existente.num_original) : i.coluna, fracionavel: existente ? existente.fracionavel : 'S', operacoes: lerOperacoes(i, cadastros, problemas, avisos) });
	}

	if (novos.length) await conferirNovos(novos, problemas, avisos, transaction);

	// Estruturas e roteiros por produto: a primeira linha do produto vale, com aviso se outra linha dele é diferente
	const estruturas = [];
	const roteirosPlano = [];
	const guardar = (destino, chave, descricao, code, dados, oQue) => {
		const ja = destino.find((x) => x.chave === chave);
		if (!ja) destino.push({ chave, descricao, code, linhas: dados });
		else if (assinatura(ja.linhas) !== assinatura(dados)) avisos.push(`${descricao} aparece nas posições ${ja.code} e ${code} com ${oQue} diferente; vale a da posição ${ja.code}`);
	};
	const filhosDe = new Map();
	for (const l of linhas) {
		if (l.code === '1') continue;
		const pai = paiDe(l.code);
		if (!filhosDe.has(pai)) filhosDe.set(pai, []);
		filhosDe.get(pai).push({ chave: l.chave, descricao: l.descricao, quantidade: l.quantidade, unidade: l.unidade });
	}
	for (const [code, filhos] of [['1', filhosDe.get('1')], ...[...filhosDe].filter(([c]) => c !== '1')]) {
		const pai = porCode.get(code);
		if (pai && filhos) guardar(estruturas, pai.chave, pai.descricao, code, filhos, 'estrutura');
	}
	for (const l of linhas) if (l.operacoes.length) guardar(roteirosPlano, l.chave, l.descricao, l.code, l.operacoes, 'roteiro');

	aplicarRegras(novos, new Set([...estruturas, ...roteirosPlano].map((x) => x.chave)), regras, problemas, avisos);
	conferirCasas(linhas, regras.casas_qtde, avisos);

	const ciclo = await acharCiclo(estruturas, transaction);
	if (ciclo) {
		const nomes = new Map([...porCode.values()].map((p) => [p.chave, p.descricao]));
		problemas.push(ciclo.length === 2
			? `${nomes.get(ciclo[0]) || `Produto ${ciclo[0]}`} aparece como componente dele mesmo`
			: `A estrutura fica em círculo: ${ciclo.map((c) => nomes.get(c) || `produto ${c}`).join(' > ')}`);
	}

	// O que já está gravado nos produtos que mudam
	const existentes = [...new Set([...estruturas, ...roteirosPlano].map((x) => x.chave).filter((c) => typeof c === 'number'))];
	const atuais = existentes.length ? await consultar(`SELECT c.CODIGO id, c.PRODUTO produto, c.SEQ seq, c.SUBPRODUTO subproduto, c.QUANTIDADE quantidade, c.ORIGEM origem, TRIM(p.DESCRICAO) descricao
		FROM ${PUB()}.com_prod c LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = c.SUBPRODUTO WHERE c.PRODUTO IN (:existentes) ORDER BY c.PRODUTO, c.SEQ, c.CODIGO`, { existentes }, transaction) : [];
	for (const e of estruturas) {
		e.antes = atuais.filter((a) => Number(a.produto) === e.chave && a.origem === 'ESTRUTURA')
			.map((a) => ({ id: Number(a.id), chave: Number(a.subproduto), descricao: a.descricao || `Produto ${a.subproduto}`, quantidade: Number(a.quantidade) }));
		e.outras = atuais.filter((a) => Number(a.produto) === e.chave && a.origem !== 'ESTRUTURA').length;
		const resumo = (ls) => ls.map((l) => [l.chave, r7(l.quantidade)]);
		e.igual = assinatura(resumo(e.antes)) === assinatura(resumo(e.linhas));
	}
	for (const r of roteirosPlano) {
		const atual = typeof r.chave === 'number' ? await roteiros.roteiroProprio(r.chave, { transaction }) : null;
		const etapas = atual ? await roteiros.etapasDoRoteiro(atual.codigo, { transaction }) : [];
		r.antes = etapas.map((e) => ({ codigo: Number(e.codigo), descricao: texto(e.descricao), celula: Number(e.cod_celula_ter), recurso: Number(e.cod_recurso), tempo: texto(e.tempo_prev) }));
		r.numero = atual ? Number(atual.numero) : 1;
		r.linhas.forEach((l) => { l.celula_nome = (celulas.find((c) => Number(c.codigo) === l.celula) || {}).nome || ''; });
		// Célula ou recurso inativo só continua na etapa que já estava no roteiro com ele
		for (const l of r.linhas) {
			const mesma = r.antes.filter((a) => semAcento(a.descricao) === semAcento(l.descricao) && a.celula === l.celula);
			const inativo = (cadastro, codigo) => cadastro.some((c) => Number(c.codigo) === codigo && c.ativo === 'N');
			if (inativo(celulas, l.celula) && !mesma.length) problemas.push(`Posição ${r.code}, operação "${l.descricao}": a célula de trabalho ${l.celula_nome || l.celula} está inativa`);
			if (inativo(recursos, l.recurso) && !mesma.some((a) => a.recurso === l.recurso)) {
				problemas.push(`Posição ${r.code}, operação "${l.descricao}": o recurso ${recursos.find((c) => Number(c.codigo) === l.recurso).nome} está inativo`);
			}
		}
		const resumo = (ls) => ls.map((l) => [semAcento(l.descricao), l.celula, l.recurso, roteiros.segundos(l.tempo)]);
		r.igual = assinatura(resumo(r.antes)) === assinatura(resumo(r.linhas));
	}
	return { problemas, avisos: [...new Set(avisos)], produto: { codigo: Number(raiz.codigo), descricao: raiz.descricao }, linhas, novos, estruturas, roteiros: roteirosPlano, regras };
}

/** Permissões que o plano exige além da 424.02: 009.02 para criar produtos e 009.03 para mudar os que já existem. */
function permissoesDoPlano(plano) {
	const lista = [];
	if (plano.novos.length) lista.push('009.02');
	if ([...plano.estruturas, ...plano.roteiros].some((x) => typeof x.chave === 'number' && !x.igual)) lista.push('009.03');
	return lista;
}

// ---------- Gravação ----------

/** Códigos padrão do produto novo: o primeiro ativo de cada cadastro (o usuário completa depois no cadastro do produto). */
async function padroes(transaction) {
	const [p] = await consultar(`SELECT
		(SELECT MIN(CODIGO) FROM ${PUB()}.cad_pgru WHERE ATIVO = 'S') grupo, (SELECT MIN(CODIGO) FROM ${PUB()}.subgrupos WHERE ATIVO = 'S') subgrupo,
		(SELECT MIN(CODIGO) FROM ${PUB()}.cad_pmar WHERE ATIVO = 'S') marca, (SELECT MIN(CODIGO) FROM ${PUB()}.cad_categ WHERE ATIVO = 'S') categoria,
		(SELECT MIN(CODIGO) FROM ${PUB()}.class_fiscal) class_fiscal`, {}, transaction);
	return p;
}

async function marcaDoProduto(marca, padrao, transaction, criadas) {
	const m = /^(\d+)\s*-\s*(.*)$/.exec(marca);
	if (!m) return padrao;
	const codigo = Number(m[1]);
	const [existe] = await consultar(`SELECT CODIGO FROM ${PUB()}.cad_pmar WHERE CODIGO = :codigo`, { codigo }, transaction);
	if (!existe) {
		await executar(`INSERT INTO ${PUB()}.cad_pmar (CODIGO, DESCRICAO, ATIVO, DATA_CADASTRO) VALUES (:codigo, :descricao, 'S', CURDATE())`, { codigo, descricao: m[2].trim() }, transaction);
		criadas.push({ codigo, descricao: m[2].trim() });
	}
	return codigo;
}

async function criarProduto(novo, base, transaction, req, marcas) {
	const valores = {
		DESCRICAO: novo.descricao, GRUPO: base.grupo, SUBGRUPO: base.subgrupo, MARCA: await marcaDoProduto(novo.marca, base.marca, transaction, marcas),
		CATEGORIA: base.categoria, CLASS_FISCAL: base.class_fiscal, NUM_FABRICANTE: novo.num_fabricante, NUM_ORIGINAL: novo.num_original, OUTRO_COD: novo.outro_cod,
		TIPO: novo.tipo, peso: novo.peso, NIVEL: novo.nivel, USAR_DESC: novo.usar_desc, ORIGEM: '0', PRODUTO_SEM_GTIN: novo.sem_gtin,
		CONTR_LOTE_SERIE: 'N', ATIVO: 'S', MOV_SALDO: novo.mov_saldo, APLICACAO: '', OBSERVACOES1: '', OBSERVACOES2: '',
	};
	const colunas = Object.keys(valores);
	const [id] = await executar(`INSERT INTO ${PUB()}.cad_prod (${colunas.map((c) => `\`${c}\``).join(', ')}, DATA_CADASTRO, DATA_RECAD, DATA_LANCAMENTO)
		VALUES (${colunas.map((c) => `:${c}`).join(', ')}, CURDATE(), CURDATE(), CURDATE())`, valores, transaction);
	await executar(`INSERT INTO ${PUB()}.unid_prod (PRODUTO, ITEM, CODUNID, SIGLA, DESCRICAO, FRACIONAVEL, FATOR_QTDE, FATOR_VAL, PADR_ENT, PADR_SAI, CODIGO_BARRAS)
		VALUES (:id, 1, :unidade, :sigla, :sigla, 'S', 1, 1, 'S', 'S', '')`, { id, unidade: novo.unidade_id, sigla: novo.unidade }, transaction);
	await estoque.criarLinhasSetores(id, { transaction, req });
	return Number(id);
}

/** Troca a estrutura do produto mantendo as linhas dos componentes que continuam (a chave única é produto + SEQ + componente). */
async function gravarEstrutura(produto, linhas, antes, transaction) {
	const livres = [...antes];
	if (antes.length) await executar(`UPDATE ${PUB()}.com_prod SET SEQ = SEQ + 1000000 WHERE PRODUTO = :produto AND ORIGEM = 'ESTRUTURA'`, { produto }, transaction);
	const [outras] = await consultar(`SELECT COALESCE(MAX(SEQ), 0) seq FROM ${PUB()}.com_prod WHERE PRODUTO = :produto AND ORIGEM <> 'ESTRUTURA'`, { produto }, transaction);
	const inicio = Math.ceil(Number(outras.seq) / 10) * 10;
	for (const [i, l] of linhas.entries()) {
		const valores = { produto, seq: inicio + (i + 1) * 10, subproduto: l.produto, quantidade: l.quantidade };
		const posicao = livres.findIndex((a) => a.chave === l.produto);
		if (posicao >= 0) {
			const [atual] = livres.splice(posicao, 1);
			await executar(`UPDATE ${PUB()}.com_prod SET SEQ = :seq, QUANTIDADE = :quantidade, SINCRONIZADO = 0 WHERE CODIGO = :id`, { ...valores, id: atual.id }, transaction);
		} else {
			await executar(`INSERT INTO ${PUB()}.com_prod (PRODUTO, SEQ, SUBPRODUTO, QUANTIDADE, SINCRONIZADO, PERDA, ORIGEM)
				VALUES (:produto, :seq, :subproduto, :quantidade, 0, 0, 'ESTRUTURA')`, valores, transaction);
		}
	}
	if (livres.length) await executar(`DELETE FROM ${PUB()}.com_prod WHERE PRODUTO = :produto AND CODIGO IN (:ids)`, { produto, ids: livres.map((l) => l.id) }, transaction);
}

const estruturaParaLog = (linhas) => ({ estrutura: linhas.map((l) => `${l.descricao}: ${Number(l.quantidade).toLocaleString('pt-BR', { maximumFractionDigits: 7 })}`).join('; ') });

/**
 * Trava os produtos que a importação muda até o fim da transação: outra importação do mesmo produto espera esta terminar
 * e não cria um segundo roteiro. Chame antes de qualquer leitura da transação.
 */
async function travar(plano, transaction) {
	const codigos = [...new Set([plano.produto && plano.produto.codigo, ...plano.estruturas.map((e) => e.chave), ...plano.roteiros.map((r) => r.chave)])]
		.filter((c) => typeof c === 'number').sort((a, b) => a - b);
	if (codigos.length) await consultar(`SELECT CODIGO FROM ${PUB()}.cad_prod WHERE CODIGO IN (:codigos) ORDER BY CODIGO FOR UPDATE`, { codigos }, transaction);
}

/**
 * Aplica o plano (sem problemas) na transação. salvarRoteiro vem do cadastro de roteiros (controllers/ppcp/roteiro.js).
 * Devolve { produto, criados, estruturas, roteiros, logs } — os logs são gravados depois do commit.
 */
async function gravar(plano, transaction, req, salvarRoteiro) {
	const logs = [];
	const codigos = new Map();
	const marcas = [];
	const base = plano.novos.length ? await padroes(transaction) : null;
	for (const n of plano.novos) {
		const id = await criarProduto(n, base, transaction, req, marcas);
		codigos.set(n.chave, id);
		logs.push({
			tabela: 'cad_prod', entidade: 'Produto', registroId: id, acao: 'I', descricao: `${n.descricao} (importador de estrutura)`,
			depois: { descricao: n.descricao, num_original: n.num_original, num_fabricante: n.num_fabricante, outro_cod: n.outro_cod, unidade: n.unidade, peso: n.peso,
				tipo: n.tipo === TIPO_PRODUTO_ACABADO ? 'Produto acabado' : 'Matéria-prima', nivel: n.nivel, mov_saldo: n.mov_saldo },
			rotulos: {
				descricao: 'Descrição', num_original: plano.regras.rotulo_identificacao_1, num_fabricante: 'Código de barras', outro_cod: plano.regras.rotulo_identificacao_2,
				unidade: 'Unidade', peso: 'Peso', tipo: 'Tipo', nivel: 'Nível', mov_saldo: 'Movimenta M.P.T.',
			},
		});
	}
	for (const m of marcas) logs.push({ tabela: 'cad_pmar', entidade: 'Marca', registroId: m.codigo, acao: 'I', descricao: `${m.descricao} (importador de estrutura)`, depois: { descricao: m.descricao }, rotulos: { descricao: 'Descrição' } });
	const codigoDe = (chave) => (typeof chave === 'number' ? chave : codigos.get(chave));

	const estruturas = plano.estruturas.filter((e) => !e.igual);
	for (const e of estruturas) {
		const produto = codigoDe(e.chave);
		await gravarEstrutura(produto, e.linhas.map((l) => ({ ...l, produto: codigoDe(l.chave) })), e.antes, transaction);
		logs.push({
			tabela: 'cad_prod', entidade: 'Produto', registroId: produto, acao: 'A', descricao: `${e.descricao} (importador de estrutura)`,
			antes: estruturaParaLog(e.antes), depois: estruturaParaLog(e.linhas), rotulos: { estrutura: 'Estrutura' },
		});
	}
	const comRoteiro = plano.roteiros.filter((r) => !r.igual);
	for (const r of comRoteiro) {
		// A etapa que continua (mesmo nome e célula) mantém o código: é ele que liga a operação das OPs já geradas ao roteiro
		const livres = [...r.antes];
		const etapas = r.linhas.map((l) => {
			const posicao = livres.findIndex((a) => semAcento(a.descricao) === semAcento(l.descricao) && a.celula === l.celula);
			return { ...l, codigo: posicao >= 0 ? livres.splice(posicao, 1)[0].codigo : 0 };
		});
		const log = await salvarRoteiro(codigoDe(r.chave), etapas, transaction);
		if (log) logs.push(log);
	}
	return { produto: plano.produto.codigo, criados: plano.novos.map((n) => ({ codigo: codigos.get(n.chave), descricao: n.descricao })), estruturas: estruturas.length, roteiros: comRoteiro.length, logs };
}

module.exports = {
	planejar, travar, gravar, permissoesDoPlano, TEMPO_PADRAO,
	interno: { normalizar, lerIdentificacao, converterUnidade, lerTempo, lerOperacoes, acharCiclo, acharUnidade, aplicarRegras, conferirCasas },
};
