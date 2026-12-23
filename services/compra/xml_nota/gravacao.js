const { PRI, PUB, consultar, executar, inserir, num, texto, maiuscula, casas } = require('./banco');
const documentos = require('../../../utils/documentos');
const helper = require('../../../utils/helper.util');
const estoque = require('../../estoque/movimento');
const precos = require('../../precos');
const { colunasDigitadas } = require('../../fiscal/tributacao/digitados');
const { lerNota, ErroXml } = require('./leitura');
const impostos = require('./impostos');
const casamento = require('./casamento');
const conferencia = require('./conferencia');

/*
 * Gravação da nota de entrada importada do XML (POST /faturamentos com importacao_xml). A API lê o XML de novo e confere
 * a chave, o fornecedor, o destinatário e se todos os itens do XML estão na nota; o que a tela manda é só a escolha de
 * produto e unidade. Tudo na transação da nota: produto e unidade novos, itens, código do fornecedor (for_prod), NCM e
 * código de barras do cadastro (parâmetros), transporte e o XML (xml_fatur). Se a nota não grava, nada fica.
 */

const FOLGA = 0.011;
const cadastro = () => require('../../../controllers/compra/produto_cadastro').interno;
const latin1 = (v, max) => texto(v).replace(/[^\u0000-ÿ]/g, '?').slice(0, max);
/** XML só com ASCII (letras acentuadas viram &#225;), como o desktop guarda em xml_fatur. */
const xmlAscii = (x) => [...String(x ?? '')].map((c) => (c.codePointAt(0) < 128 ? c : `&#${c.codePointAt(0)};`)).join('');

/* ------------------------------------------------------------------ antes da transação */

/** Unidade nova de um produto que já existe: { codunid, fator_qtde } → unidade, ou o problema. */
async function conferirUnidadeNova(bruta, produto, rotulo, erros) {
	const [u] = await consultar(`SELECT CODIGO, TRIM(SIGLA) SIGLA, TRIM(DESCRICAO) DESCRICAO FROM ${PUB()}.cad_unid WHERE CODIGO = :c`, { c: num(bruta.codunid) });
	const fator = casas(String(bruta.fator_qtde ?? '').replace(',', '.'), 7);
	if (!u) { erros.push(`${rotulo}: escolha a unidade de medida nova.`); return null; }
	if (!(fator > 0) || fator > 9999) { erros.push(`${rotulo}: informe quantas unidades base cabem em 1 ${texto(u.SIGLA)} (maior que zero, até 9.999).`); return null; }
	const atuais = await consultar(`SELECT CODUNID, FATOR_QTDE, TRIM(SIGLA) SIGLA FROM ${PUB()}.unid_prod WHERE PRODUTO = :produto`, { produto });
	if (atuais.some((a) => num(a.CODUNID) === num(u.CODIGO))) { erros.push(`${rotulo}: a unidade ${texto(u.SIGLA)} já existe no produto ${produto}; escolha-a na lista.`); return null; }
	if (Math.abs(fator - 1) < 1e-7) { erros.push(`${rotulo}: o produto ${produto} já tem a unidade base (fator 1); escolha-a na lista.`); return null; }
	const [prod] = await consultar(`SELECT CONTR_LOTE_SERIE C FROM ${PUB()}.cad_prod WHERE CODIGO = :produto`, { produto });
	if (maiuscula(prod && prod.C) === 'S' && (await conferencia.parametros()).controle_lote !== 'L') { erros.push(`${rotulo}: produto com controle de série não pode ter mais de uma unidade de medida.`); return null; }
	return { id: 0, item: 0, codunid: num(u.CODIGO), sigla: texto(u.SIGLA), descricao: texto(u.DESCRICAO).slice(0, 50), fator_qtde: fator, fator_val: fator, fracionavel: 'S' };
}

/** Produto novo: valida como o cadastro de produtos e devolve o que gravar. */
async function conferirProdutoNovo(bruto, rotulo, erros) {
	const c = cadastro();
	const regras = await require('../../../controllers/compra/produto_vinculos').regras();
	const corpo = {
		descricao: bruto.descricao, tipo: bruto.tipo, grupo: bruto.grupo, subgrupo: bruto.subgrupo || 0, marca: bruto.marca || 0, class_fiscal: bruto.class_fiscal,
		num_fabricante: bruto.num_fabricante || '', cest: bruto.cest || '', origem: bruto.origem || '0', contr_lote_serie: maiuscula(bruto.contr_lote_serie) === 'S' ? 'S' : 'N',
		mov_saldo: regras.mov_saldo_padrao, nivel: bruto.nivel || regras.nivel_padrao, usar_desc: regras.usar_desc_padrao,
		// a repetição permitida pelo parâmetro já foi vista na conferência (o produto apareceria na lista)
		confirmar_codigo_barras: true, confirmar_referencia: true,
	};
	const problemas = [];
	const r = await c.montarProduto(corpo, null, undefined, regras);
	problemas.push(...r.problemas);
	const unidades = await c.montarUnidades([{ codunid: bruto.codunid, fator_qtde: 1, fator_val: 1, padr_ent: 'S', padr_sai: 'S', fracionavel: maiuscula(bruto.fracionavel) === 'N' ? 'N' : 'S' }], problemas);
	await c.conferirSerie(r.dados, unidades, problemas);
	erros.push(...problemas.map((p) => `${rotulo}: produto novo — ${p.charAt(0).toLowerCase()}${p.slice(1)}.`));
	return problemas.length ? null : { dados: r.dados, unidades };
}

/** Confere se as linhas da nota são os itens do XML e quais ainda têm os valores dele. Pura. */
function conferirLinhas(nota, itens, tributavel = false) {
	const erros = [];
	const avisos = [];
	const exatos = new Set();
	const doXml = new Map(nota.itens.map((i) => [i.item, i]));
	const linhas = new Map();
	itens.forEach((b, n) => {
		const numero = num(b && b.xml_item);
		if (!numero) return;
		if (!doXml.has(numero)) { erros.push(`Item ${n + 1}: o item ${numero} não existe no XML.`); return; }
		if (!linhas.has(numero)) linhas.set(numero, []);
		linhas.get(numero).push(b);
	});
	const faltam = nota.itens.filter((i) => !linhas.has(i.item));
	if (faltam.length) erros.push(`${faltam.length === 1 ? 'Falta na nota o item' : 'Faltam na nota os itens'} do XML: ${faltam.slice(0, 5).map((i) => `${i.item} - ${i.descricao}`).join('; ')}${faltam.length > 5 ? ` e mais ${faltam.length - 5}` : ''}.`);
	const extras = itens.filter((b) => !num(b && b.xml_item)).length;
	if (extras) avisos.push(`A nota tem ${extras} ${extras === 1 ? 'item que não está' : 'itens que não estão'} no XML do fornecedor.`);
	for (const [numero, lista] of linhas) {
		const x = doXml.get(numero);
		const m = casamento.medida(x, tributavel);
		const soma = (fn) => lista.reduce((s, b) => s + num(fn(b)), 0);
		const igual = Math.abs(soma((b) => b.quantidade) - m.quantidade) < 1e-5
			&& Math.abs(soma((b) => num(b.quantidade) * num(b.valor_unitario)) - x.total) < FOLGA && Math.abs(soma((b) => b.valor_desconto) - x.desconto) < FOLGA;
		if (igual) exatos.add(numero);
		else avisos.push(`Item ${numero} do XML (${x.descricao}): quantidade, preço ou desconto foi alterado; os impostos foram calculados pelas alíquotas do XML.`);
	}
	return { erros, avisos, exatos, linhas };
}

/**
 * Lê e confere a importação do corpo da nota. null quando a nota não veio de XML. Completa o corpo com a chave, o número
 * e a emissão do XML. Devolve { importacao, erros }.
 */
async function preparar(corpo, { usuarioId, ErroPermissao }) {
	const i = corpo.importacao_xml;
	if (!i || typeof i !== 'object' || !i.xml) return null;
	const erros = [];
	const nota = lerNota(i.xml);
	const itens = Array.isArray(corpo.itens) ? corpo.itens : [];
	const transacao = await conferencia.lerTransacao(corpo.transacao, corpo.filial);
	const [empresa] = await consultar(`SELECT CNPJ, TRIM(NOME_REDUZ) NOME FROM ${PRI()}.empresas WHERE FILIAL = :f`, { f: num(corpo.filial) });
	const parametros = await conferencia.parametros();

	// Já lançada: responde antes de conferir o resto (depois de gravar, produto e unidade novos já existiriam)
	const lancada = await conferencia.notaComAChave(nota.chave, num(corpo.filial));
	if (lancada) throw Object.assign(new ErroXml('Chave já lançada.', 409), { lancada });

	const chave = texto(corpo.chave_nfe).replace(/\D/g, '');
	if (chave && chave !== nota.chave) erros.push('A chave da NF-e foi alterada e não é a do XML importado.');
	if (num(corpo.numero_nf) && num(corpo.numero_nf) !== nota.numero) erros.push(`O número da nota no XML é ${nota.numero}.`);
	if (corpo.data_emissao && String(corpo.data_emissao).slice(0, 10) !== nota.emissao) erros.push('A data de emissão é diferente da do XML.');
	Object.assign(corpo, { chave_nfe: nota.chave, numero_nf: nota.numero, data_emissao: nota.emissao });
	if (transacao && maiuscula(transacao.ent_sai) !== 'E') erros.push('XML de fornecedor só entra em transação de entrada.');
	const fornecedores = await conferencia.fornecedoresDoDocumento(nota.emitente.documento);
	if (maiuscula(corpo.cli_for || 'F') !== 'F' || !fornecedores.some((f) => f.codigo === num(helper.verificarDecodificarPk(corpo.codigo_cli_for)))) {
		erros.push(`O fornecedor da nota não é o do XML (${nota.emitente.razao_social}, ${documentos.formatar(nota.emitente.documento)}).`);
	}
	const outro = conferencia.conferirDestinatario(nota, empresa && empresa.CNPJ, texto(empresa && empresa.NOME) || 'a empresa escolhida');
	if (outro && i.confirmar_destinatario !== true) erros.push(`${outro} Confirme o destinatário para continuar.`);

	const tributavel = num(transacao && transacao.unidade_medida_importacao) === 1;
	const conferidas = conferirLinhas(nota, itens, tributavel);
	erros.push(...conferidas.erros);

	const temNovo = itens.some((b) => b && b.produto_novo && !num(helper.verificarDecodificarPk(b.produto_id)));
	const temUnidade = itens.some((b) => b && b.unidade_nova && !num(b.unidade_id) && !b.produto_novo);
	if (temNovo && !(await helper.verificarPermissao('009.02', usuarioId))) throw new ErroPermissao('cadastrar produtos na nota', { codigo: '009.02', nome: 'Novo', produto: true });
	if (temUnidade && !(await helper.verificarPermissao('009.03', usuarioId))) throw new ErroPermissao('incluir unidade no produto pela nota', { codigo: '009.03', nome: 'Alterar', produto: true });

	// Produto e unidade novos: conferidos aqui, gravados na transação da nota. O mesmo código do fornecedor é um produto só.
	const doXml = new Map(nota.itens.map((x) => [x.item, x]));
	const novos = new Map();
	const unidadesNovas = new Map();
	const linhas = [];
	const calcular = impostos.gruposCalculados(transacao);
	const avisos = [...conferidas.avisos];
	for (const [n, b] of itens.entries()) {
		const x = doXml.get(num(b && b.xml_item)) || null;
		const linha = { x, produto: null, unidade: null, tributos: null, exato: !!x && conferidas.exatos.has(x.item) };
		linhas.push(linha);
		if (!b) continue;
		const rotulo = `Item ${n + 1}`;
		const produtoId = num(helper.verificarDecodificarPk(b.produto_id));
		if (!produtoId && b.produto_novo && x) {
			const k = (x.codigo || `#${x.item}`).toUpperCase();
			if (!novos.has(k)) novos.set(k, { ...(await conferirProdutoNovo(b.produto_novo, rotulo, erros)), chave: -(novos.size + 1), codigo: 0 });
			linha.produto = novos.get(k);
		} else if (produtoId && b.unidade_nova && !num(b.unidade_id)) {
			const k = `${produtoId}:${num(b.unidade_nova.codunid)}`;
			if (!unidadesNovas.has(k)) unidadesNovas.set(k, { produto: produtoId, unidade: await conferirUnidadeNova(b.unidade_nova, produtoId, rotulo, erros) });
			linha.unidade = unidadesNovas.get(k);
		}
		if (x && !b.tributos) {
			const t = impostos.tributosDoItem(x, calcular);
			const d = t ? colunasDigitadas(t, rotulo) : { colunas: null, erros: [] };
			if (d.colunas) linha.tributos = { colunas: d.colunas, extras: impostos.colunasExtras(x, t.calcular), calcular: t.calcular, valores: t.valores };
			else if (d.erros.length) avisos.push(`${rotulo}: os impostos do XML não puderam ser usados (${d.erros.join('; ')}); valeu a regra fiscal.`);
		}
	}
	// Valores exatos do item repartidos entre as linhas dele
	for (const numero of conferidas.exatos) {
		const partes = linhas.map((l, n) => ({ l, b: itens[n] })).filter(({ l }) => l.x && l.x.item === numero);
		const comTributos = partes.filter(({ l }) => l.tributos);
		if (!comTributos.length) continue;
		if (comTributos.length !== partes.length) { comTributos.forEach(({ l }) => { l.tributos.valores = null; }); continue; }
		const pesos = partes.map(({ b }) => num(b.quantidade) * num(b.valor_unitario));
		impostos.dividirValores(partes[0].l.tributos.valores, pesos).forEach((v, k) => { partes[k].l.tributos.valores = v; });
	}
	// Frete, seguro e outras do item só valem com os do cabeçalho iguais aos do XML (senão, o rateio do cálculo)
	const mesmo = (campo, total) => Math.abs(num(String(corpo[campo] ?? 0).replace(',', '.')) - total) < FOLGA;
	const cabecalhoIgual = { frete: mesmo('valor_frete', nota.totais.vFrete), seguro: mesmo('valor_seguro', nota.totais.vSeg), outras: mesmo('valor_outras_despesas', nota.totais.vOutro) };
	const todasExatas = linhas.every((l) => l.tributos && l.tributos.valores && l.exato);
	for (const l of linhas) {
		if (!l.tributos) continue;
		if (!l.exato) l.tributos.valores = null;
		if (l.tributos.valores) for (const c of ['frete', 'seguro', 'outras']) if (!cabecalhoIgual[c] || !todasExatas) delete l.tributos.valores[c];
	}
	return { importacao: { xml: String(i.xml), nota, transacao, parametros, linhas, novos: [...novos.values()], unidadesNovas: [...unidadesNovas.values()], avisos, tributavel, auditorias: [], criados: [] }, erros };
}

/* ------------------------------------------------------------------ dentro da transação */

/** Cadastra os produtos e as unidades novas e põe os códigos deles nos itens da nota. */
async function criarCadastros(imp, itens, { transaction, req, usuarioId }) {
	const c = cadastro();
	for (const novo of imp.novos) {
		const { dados, unidades } = novo;
		const campos = c.colunasProduto(dados);
		novo.codigo = await inserir(`INSERT INTO ${PUB()}.cad_prod (${campos.map((k) => `\`${c.campoDe(k).coluna}\``).join(', ')}, DATA_CADASTRO, DATA_RECAD, DATA_LANCAMENTO)
			VALUES (${campos.map((k) => `:${k}`).join(', ')}, :hoje, :hoje, :hoje)`, { ...c.valoresGravacao(dados), hoje: c.hoje() }, transaction);
		novo.unidade = { ...unidades[0], id: await gravarUnidade(novo.codigo, unidades[0], 1, transaction), item: 1 };
		const tabelas = await consultar(`SELECT CODIGO FROM ${PUB()}.tab_precos WHERE ATIVO = 'S' AND PADRAO = 'S'`, {}, transaction);
		for (const t of tabelas) await precos.gravarPrecoManual({ produto: novo.codigo, tabela: num(t.CODIGO), preco: 0, promocao: 0, unidProd: novo.unidade.id, criarSeZerado: true }, { transaction, usuario: num(usuarioId), origem: 'P' });
		await estoque.criarLinhasSetores(novo.codigo, { transaction, req });
		imp.criados.push({ codigo: novo.codigo, descricao: dados.descricao });
	}
	for (const u of imp.unidadesNovas) {
		const [ultimo] = await consultar(`SELECT COALESCE(MAX(ITEM), 0) I FROM ${PUB()}.unid_prod WHERE PRODUTO = :produto`, { produto: u.produto }, transaction);
		u.unidade.item = num(ultimo.I) + 1;
		u.unidade.id = await gravarUnidade(u.produto, { ...u.unidade, padr_ent: 'N', padr_sai: 'N' }, u.unidade.item, transaction);
		imp.auditorias.push({
			tabela: 'cad_prod', entidade: 'Produto', registroId: u.produto, acao: 'A', rotulos: { unidades: 'Unidades' }, antes: { unidades: '' },
			depois: { unidades: `${u.unidade.sigla} x${u.unidade.fator_qtde}` }, descricao: 'unidade incluída pela importação do XML da nota de entrada',
		});
	}
	itens.forEach((item, n) => {
		const l = imp.linhas[n];
		if (l.produto) {
			item.produtoId = l.produto.codigo;
			item.produto = { ...item.produto, codigo: l.produto.codigo };
			Object.assign(item.unid, { id: l.produto.unidade.id, item: 1 });
		} else if (l.unidade) Object.assign(item.unid, { id: l.unidade.unidade.id, item: l.unidade.unidade.item });
	});
}

const gravarUnidade = (produto, u, item, transaction) => inserir(`INSERT INTO ${PUB()}.unid_prod (PRODUTO, ITEM, CODUNID, SIGLA, DESCRICAO, FRACIONAVEL, FATOR_QTDE, FATOR_VAL, PADR_ENT, PADR_SAI)
	VALUES (:produto, :item, :codunid, :sigla, :descricao, :fracionavel, :fator_qtde, :fator_val, :padr_ent, :padr_sai)`,
{ produto, item, codunid: u.codunid, sigla: u.sigla, descricao: u.descricao, fracionavel: u.fracionavel, fator_qtde: u.fator_qtde, fator_val: u.fator_val, padr_ent: u.padr_ent, padr_sai: u.padr_sai }, transaction);

/** O que fazer com o código do fornecedor no produto. Pura: 'nada' | 'preencher' | 'incluir' | 'outro'. */
function acaoDoCodigo(linhas, { produto, codigo }) {
	const igual = (a) => maiuscula(a) === maiuscula(codigo);
	if (linhas.some((l) => num(l.PRODUTO) === produto && igual(l.COD_PROD))) return 'nada';
	if (linhas.some((l) => num(l.PRODUTO) !== produto && igual(l.COD_PROD))) return 'outro';
	return linhas.some((l) => num(l.PRODUTO) === produto && !texto(l.COD_PROD)) ? 'preencher' : 'incluir';
}

/** Grava o código do fornecedor em cada produto, para a próxima nota já vir relacionada. */
async function gravarCodigos(imp, itens, fornecedor, transaction) {
	const pares = new Map();
	itens.forEach((item, n) => { const { x } = imp.linhas[n]; if (x && x.codigo) pares.set(`${item.produtoId}|${x.codigo.toUpperCase()}`, { produto: item.produtoId, codigo: latin1(x.codigo, 200) }); });
	for (const par of pares.values()) {
		const d = { fornecedor, ...par };
		const linhas = await consultar(`SELECT CODIGO, PRODUTO, COD_PROD FROM ${PRI()}.for_prod WHERE FORNECEDOR = :fornecedor AND (PRODUTO = :produto OR COD_PROD = :codigo)`, d, transaction);
		const acao = acaoDoCodigo(linhas, par);
		if (acao === 'preencher') await executar(`UPDATE ${PRI()}.for_prod SET COD_PROD = :codigo WHERE CODIGO = :linha`, { ...d, linha: linhas.find((l) => num(l.PRODUTO) === par.produto && !texto(l.COD_PROD)).CODIGO }, transaction);
		else if (acao === 'incluir') await executar(`INSERT INTO ${PRI()}.for_prod (FORNECEDOR, PRODUTO, COD_PROD) VALUES (:fornecedor, :produto, :codigo)`, d, transaction);
		else if (acao === 'outro') imp.avisos.push(`O código ${par.codigo} do fornecedor já está ligado ao produto ${linhas.find((l) => num(l.PRODUTO) !== par.produto && maiuscula(l.COD_PROD) === maiuscula(par.codigo)).PRODUTO}: a ligação foi mantida.`);
	}
}

/** NCM e código de barras do cadastro pelos do XML, conforme os parâmetros do sistema. */
async function atualizarProdutos(imp, itens, transaction) {
	const p = imp.parametros;
	if (!p.atualizar_ncm && !p.atualizar_barras) return;
	const classes = p.atualizar_ncm ? await conferencia.classesFiscais(imp.nota.itens.map((i) => i.ncm)) : new Map();
	const feitos = new Set();
	const novos = new Set(imp.novos.map((n) => n.codigo));
	for (const [n, item] of itens.entries()) {
		const { x } = imp.linhas[n];
		if (!x || feitos.has(item.produtoId) || novos.has(item.produtoId)) continue;
		feitos.add(item.produtoId);
		const produto = (await casamento.lerProdutos([item.produtoId], transaction)).get(item.produtoId);
		if (!produto) continue;
		const mudar = {};
		const antes = {};
		const classe = classes.get(x.ncm);
		if (classe && produto.ncm.replace(/\D/g, '') !== x.ncm) { mudar.CLASS_FISCAL = classe.codigo; antes.ncm = produto.ncm; }
		// Código de barras da embalagem não é o do produto: só o da unidade de fator 1
		const { gtin } = casamento.medida(x, imp.tributavel);
		if (p.atualizar_barras && gtin && Math.abs(num(item.unid && item.unid.fatorQtde) - 1) < 1e-7 && produto.codigo_barras !== gtin) {
			const [outro] = p.barras_repetido ? [] : await consultar(`SELECT CODIGO FROM ${PUB()}.cad_prod WHERE NUM_FABRICANTE = :gtin AND CODIGO <> :c LIMIT 1`, { gtin, c: item.produtoId }, transaction);
			if (outro) imp.avisos.push(`O código de barras ${gtin} já é do produto ${outro.CODIGO}: o do produto ${item.produtoId} não foi atualizado.`);
			else { mudar.NUM_FABRICANTE = gtin; antes.codigo_barras = produto.codigo_barras; }
		}
		const colunas = Object.keys(mudar);
		if (!colunas.length) continue;
		await executar(`UPDATE ${PUB()}.cad_prod SET ${colunas.map((k) => `${k} = :${k}`).join(', ')}, DATA_RECAD = CURDATE() WHERE CODIGO = :codigo`, { ...mudar, codigo: item.produtoId }, transaction);
		imp.auditorias.push({
			tabela: 'cad_prod', entidade: 'Produto', registroId: item.produtoId, acao: 'A', rotulos: { ncm: 'Classificação fiscal (NCM)', codigo_barras: 'Código de barras' }, antes,
			depois: { ...(mudar.CLASS_FISCAL ? { ncm: classe.ncm } : {}), ...(mudar.NUM_FABRICANTE ? { codigo_barras: gtin } : {}) }, descricao: `atualizado pelo XML da nota de entrada nº ${imp.nota.numero}`,
		});
	}
}

/** Colunas de transporte de cad_nf. Pura (transportadora = código em cad_forn). */
function colunasTransporte(t, transportadora) {
	const [r1 = {}, r2 = {}] = t.reboques;
	const v = t.volumes;
	const limite = (n) => Math.min(casas(n, 2), 99999999.99);
	return {
		...(transportadora ? { TRANSPORTADORA: transportadora } : {}),
		PLACA_VEICULO: latin1(t.veiculo.placa, 8), ESTADO_VEICULO: latin1(t.veiculo.uf, 2), RNTC_VEICULO: latin1(t.veiculo.rntc, 20),
		PLACA_REBOQUE_1: latin1(r1.placa, 8), ESTADO_REBOQUE_1: latin1(r1.uf, 2), RNTC_REBOQUE_1: latin1(r1.rntc, 20),
		PLACA_REBOQUE_2: latin1(r2.placa, 8), ESTADO_REBOQUE_2: latin1(r2.uf, 2), RNTC_REBOQUE_2: latin1(r2.rntc, 20),
		QUANTIDADE: limite(v.quantidade), ESPECIE: latin1(v.especie, 20), MARCA: latin1(v.marca, 20), NUMERO: latin1(v.numeracao, 20), PESO_BRUTO: limite(v.peso_bruto), PESO_LIQUIDO: limite(v.peso_liquido),
	};
}

/** Transporte e XML da nota. */
async function gravarDocumento(imp, nota, transaction) {
	const t = imp.nota.transporte;
	const [transportadora] = t.transportadora.documento ? await conferencia.fornecedoresDoDocumento(t.transportadora.documento, transaction) : [];
	if (t.transportadora.documento && !transportadora) imp.avisos.push(`A transportadora do XML (${t.transportadora.nome}) não está no cadastro de fornecedores: a nota ficou sem transportadora.`);
	const colunas = colunasTransporte(t, transportadora && transportadora.codigo);
	await executar(`UPDATE ${PRI()}.cad_nf SET ${Object.keys(colunas).map((k) => `${k} = :${k}`).join(', ')} WHERE CODIGO = :nota`, { ...colunas, nota }, transaction);
	await executar(`INSERT INTO ${PRI()}.xml_fatur (FATUR, XML_NFE) VALUES (:nota, :xml) ON DUPLICATE KEY UPDATE XML_NFE = VALUES(XML_NFE)`, { nota, xml: xmlAscii(imp.xml) }, transaction);
}

/** Itens da nota com os impostos do XML, para services/fiscal/tributacao/nota.js: ITEM → { calcular, valores }. */
const importados = (imp) => new Map(imp.linhas.map((l, n) => [n + 1, l.tributos && { calcular: l.tributos.calcular, valores: l.tributos.valores }]).filter(([, t]) => t));

/** Auditoria dos cadastros mudados pela nota (depois da gravação). */
async function auditorias(imp) {
	const c = cadastro();
	const lista = [...imp.auditorias];
	for (const novo of imp.criados) {
		const produto = await c.lerProduto(novo.codigo);
		if (produto) lista.push({ ...c.logCom(produto), registroId: novo.codigo, acao: 'I', depois: c.paraLog(produto), descricao: `${produto.descricao} (importação do XML da nota de entrada nº ${imp.nota.numero})` });
	}
	return lista;
}

/** Integrações que recebem o produto novo, como no cadastro de produtos. */
async function avisarIntegracoes(imp) {
	for (const { codigo } of imp.criados) {
		await require('../../integracao/mercos/enfileirar').aoGravar('PRODUTO', codigo);
		await require('../../integracao/anymarket/enfileirar').produto(codigo);
		await require('../../integracao/commerceplus/enfileirar').produto(codigo);
		await require('../../integracao/tray/enfileirar').produto(codigo);
		await require('../../integracao/wapstore/enfileirar').produto(codigo);
		await require('../../integracao/distribuidor/enfileirar').produto(codigo);
	}
}

module.exports = {
	preparar, criarCadastros, gravarCodigos, atualizarProdutos, gravarDocumento, importados, auditorias, avisarIntegracoes, ErroXml,
	// puras (testes)
	conferirLinhas, acaoDoCodigo, colunasTransporte, xmlAscii,
	// a conferência mostra os mesmos problemas antes de salvar
	conferirProdutoNovo, conferirUnidadeNova,
};
