const helper = require('../../../utils/helper.util');
const regras = require('./regras');
const consulta = require('./consulta');

/*
 * Validação do corpo "alteracoes" da prévia/efetivação. Cada campo marcado na tela chega como um objeto; o que não
 * chega fica como está em cada produto. Devolve { problemas, alteracoes, novos } (novos: o valor novo em texto).
 *
 *   grupo | subgrupo | categoria | marca | modelo: { valor }       (0 = sem, onde o cadastro aceita; grupo não)
 *   class_fiscal: { valor, limpar_cest }                            ativo: { valor: 'S' | 'N' }
 *   compra_automatica: { habilitar: 'S' | 'N', fornecedor }         descricao: { modelo: '[GRADE.DESCRIÇÃO] [COR.VALOR]' }
 *   estrutura: { acao: 'inserir' | 'remover', subproduto, quantidade }
 *   cross_docking: { empresa, integrar, site_ativo, sincronizar, saldo, saldo_fixo, prazo_adicional, tipo_estoque, centros: [] }
 *   skus_precode: { itens: [{ empresa, precode_id }] }
 */

const { consultar } = consulta;
const LIMITE_QTD = 999999999;
const codigo = (v) => Number(helper.verificarDecodificarPk(v));
const numero = (v) => {
	if (v === null || v === undefined || v === '') return NaN;
	if (typeof v === 'number') return v;
	const t = String(v).trim();
	return Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
};
const marcado = (v) => v !== undefined && v !== null && v !== false;

// Tabela, expressão do nome e se exige "ativo" de cada campo de código
const BUSCAS = {
	grupo: { sql: 'SELECT CODIGO codigo, TRIM(NOME) nome, ATIVO ativo FROM cad_pgru WHERE CODIGO = :c' },
	categoria: { sql: 'SELECT CODIGO codigo, TRIM(DESCRICAO) nome, ATIVO ativo FROM cad_categ WHERE CODIGO = :c' },
	marca: { sql: 'SELECT CODIGO codigo, TRIM(DESCRICAO) nome, NULL ativo FROM cad_pmar WHERE CODIGO = :c' },
	modelo: { sql: 'SELECT ID codigo, TRIM(DESCRICAO) nome, ATIVO ativo FROM modelo_produto WHERE ID = :c' },
	class_fiscal: { sql: 'SELECT CODIGO codigo, TRIM(NCM) nome, TRIM(DESCRICAO) descricao, DATA_FIM fim FROM class_fiscal WHERE CODIGO = :c' },
};

async function campoCodigo(campo, entrada, problemas, alteracoes, novos, t) {
	const c = regras.CAMPOS_CODIGO[campo];
	const valor = codigo(entrada.valor);
	if (!Number.isInteger(valor) || valor < 0 || (!valor && !c.aceitaZero)) { problemas.push(`${c.rotulo}: escolha o novo valor.`); return; }
	if (!valor) { alteracoes[campo] = { codigo: 0, rotulo: c.semValor }; novos[campo] = c.semValor; return; }
	if (campo === 'subgrupo') { alteracoes.subgrupo = { codigo: valor, rotulo: `Subgrupo ${valor}` }; return; }
	const [r] = await consultar(BUSCAS[campo].sql, { c: valor }, t);
	if (!r) { problemas.push(`${c.rotulo} ${valor} não encontrado(a).`); return; }
	if (r.ativo === 'N') { problemas.push(`${c.rotulo} ${valor} - ${r.nome} está inativo(a).`); return; }
	const rotulo = `${r.nome || valor} (${valor})`;
	alteracoes[campo] = { codigo: valor, rotulo, nome: r.nome };
	if (campo === 'class_fiscal') Object.assign(alteracoes[campo], { ncm: r.nome, limparCest: entrada.limpar_cest === true });
	novos[campo] = rotulo;
}

async function subgrupoDoGrupo(alteracoes, novos, problemas, t) {
	const s = alteracoes.subgrupo;
	if (!s || !s.codigo) return;
	const [r] = await consultar('SELECT TRIM(DESCRICAO) nome FROM subgrupos WHERE CODIGO = :s' + (alteracoes.grupo ? ' AND COD_GRUPO = :g' : ' ORDER BY COD_GRUPO LIMIT 1'), { s: s.codigo, g: alteracoes.grupo ? alteracoes.grupo.codigo : 0 }, t);
	if (!r) {
		problemas.push(alteracoes.grupo ? `O subgrupo ${s.codigo} não pertence ao grupo ${alteracoes.grupo.rotulo}.` : `Subgrupo ${s.codigo} não encontrado.`);
		return;
	}
	if (alteracoes.grupo) { s.rotulo = `${r.nome} (${s.codigo})`; novos.subgrupo = s.rotulo; } else novos.subgrupo = `Subgrupo ${s.codigo} do grupo de cada produto`;
}

async function compraAutomatica(entrada, problemas, alteracoes, novos, t) {
	const habilitar = String(entrada.habilitar || '').toUpperCase();
	if (!['S', 'N'].includes(habilitar)) { problemas.push('Compra automática: escolha se fica habilitada ou não.'); return; }
	const fornecedor = codigo(entrada.fornecedor || 0);
	if (!Number.isInteger(fornecedor) || fornecedor < 0) { problemas.push('Compra automática: fornecedor inválido.'); return; }
	if (habilitar === 'S' && !fornecedor) { problemas.push('Compra automática: escolha o fornecedor para habilitar a compra automática.'); return; }
	let rotulo = 'Sem fornecedor';
	if (fornecedor) {
		const [f] = await consultar("SELECT IF(NOME_FANTASIA REGEXP '[0-9A-Za-zÀ-ú]', TRIM(NOME_FANTASIA), TRIM(RAZAO_SOCIAL)) nome, ATIVO ativo FROM cad_forn WHERE CODIGO = :c", { c: fornecedor }, t);
		if (!f) { problemas.push(`Fornecedor ${fornecedor} não encontrado.`); return; }
		if (f.ativo === 'N') { problemas.push(`O fornecedor ${fornecedor} - ${f.nome} está inativo.`); return; }
		rotulo = `${f.nome} (${fornecedor})`;
	}
	alteracoes.compra_automatica = { habilitar, fornecedor, rotulo };
	novos.compra_automatica = `${habilitar === 'S' ? 'Habilitada' : 'Desabilitada'} · ${rotulo}`;
}

async function estruturaComponente(entrada, problemas, alteracoes, novos, t) {
	const acao = entrada.acao;
	if (!['inserir', 'remover'].includes(acao)) { problemas.push('Estrutura: escolha incluir ou remover o componente.'); return; }
	const subproduto = codigo(entrada.subproduto);
	if (!Number.isInteger(subproduto) || subproduto <= 0) { problemas.push('Estrutura: escolha o componente.'); return; }
	const [c] = await consultar(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, p.ATIVO ativo, u.FRACIONAVEL fracionavel, TRIM(u.SIGLA) unidade,
			(SELECT COUNT(*) FROM unid_prod b WHERE b.PRODUTO = p.CODIGO AND b.PADR_SAI = 'S' AND ROUND(b.FATOR_QTDE, 6) = 1 AND ROUND(b.FATOR_VAL, 6) = 1) base
		FROM cad_prod p LEFT JOIN unid_prod u ON u.CODIGO = (SELECT u2.CODIGO FROM unid_prod u2 WHERE u2.PRODUTO = p.CODIGO AND u2.PADR_SAI = 'S' ORDER BY u2.ITEM LIMIT 1)
		WHERE p.CODIGO = :c`, { c: subproduto }, t);
	if (!c) { problemas.push(`Estrutura: componente ${subproduto} não encontrado.`); return; }
	const rotulo = `${c.codigo} - ${c.descricao}`;
	let quantidade = 0;
	if (acao === 'inserir') {
		quantidade = Math.round(numero(entrada.quantidade) * 1e7) / 1e7;
		if (!(quantidade > 0) || quantidade > LIMITE_QTD) { problemas.push('Estrutura: informe a quantidade do componente (maior que zero).'); return; }
		if (c.ativo === 'N') { problemas.push(`Estrutura: o componente ${rotulo} está inativo.`); return; }
		if (!Number(c.base)) { problemas.push(`Estrutura: o componente ${rotulo} precisa ter a unidade padrão de saída com fator 1 (Unidades de medida do cadastro dele).`); return; }
		if (c.fracionavel === 'N' && !Number.isInteger(quantidade)) { problemas.push(`Estrutura: a unidade do componente ${rotulo} não é fracionável; use uma quantidade inteira.`); return; }
	}
	const quantidadeTexto = `${quantidade.toLocaleString('pt-BR', { maximumFractionDigits: 7 })}${c.unidade ? ` ${c.unidade}` : ''}`;
	alteracoes.estrutura = { acao, subproduto, quantidade, rotulo, quantidadeTexto, descricao: c.descricao };
	novos.estrutura = acao === 'inserir' ? `Incluir ${rotulo} (${quantidadeTexto})` : `Remover ${rotulo}`;
}

function descricaoPersonalizada(entrada, problemas, alteracoes, novos) {
	const modelo = String(entrada.modelo || '').replace(/\s+/g, ' ').trim();
	if (!modelo) { problemas.push('Descrição: escreva o modelo da nova descrição.'); return; }
	if (modelo.length > 500) { problemas.push('Descrição: o modelo pode ter até 500 caracteres.'); return; }
	const invalidas = regras.variaveisDoModelo(modelo).filter((v) => !v.propriedade).map((v) => v.marca);
	if (invalidas.length) { problemas.push(`Descrição: variável desconhecida ${invalidas.join(', ')}. Use as da lista (CÓDIGO, DESCRIÇÃO, DESCRIÇÃO REDUZIDA, VALOR, VALOR_REDUZIDO).`); return; }
	alteracoes.descricao = { modelo };
	novos.descricao = `Pelo modelo "${modelo}"`;
}

async function crossDocking(entrada, problemas, alteracoes, novos, t) {
	const empresas = await consulta.empresasPrecode(t);
	const empresa = empresas.find((e) => e.filial === Number(entrada.empresa));
	if (!empresa) { problemas.push('Cross-docking Precode: escolha uma filial com a integração Precode ativa.'); return; }
	const sn = (v) => (String(v || '').toUpperCase() === 'S' ? 'S' : 'N');
	const sincronizar = String(entrada.sincronizar || '').toUpperCase();
	if (!regras.SINCRONIZAR[sincronizar]) { problemas.push('Cross-docking Precode: escolha como sincronizar o estoque.'); return; }
	const saldo = String(entrada.saldo || '').toUpperCase() === 'FIXO' ? 'FIXO' : 'CALCULADO';
	const saldoFixo = entrada.saldo_fixo === '' || entrada.saldo_fixo === undefined || entrada.saldo_fixo === null ? 0 : numero(entrada.saldo_fixo);
	if (!(saldoFixo >= 0) || saldoFixo > 99999999.99) { problemas.push('Cross-docking Precode: saldo fixo inválido.'); return; }
	let prazo = null;
	if (empresa.prazo_adicional && entrada.prazo_adicional !== undefined && entrada.prazo_adicional !== null && entrada.prazo_adicional !== '') {
		prazo = numero(entrada.prazo_adicional);
		if (!Number.isInteger(prazo) || prazo < 0 || prazo > 999) { problemas.push('Cross-docking Precode: prazo adicional de 0 a 999 dias.'); return; }
	}
	let tipo = null;
	if (empresa.tipo_estoque) {
		tipo = String(entrada.tipo_estoque || '').toUpperCase();
		if (!regras.TIPOS_ESTOQUE[tipo]) { problemas.push('Cross-docking Precode: escolha o tipo de estoque Precode.'); return; }
	}
	const opcoes = await consulta.opcoes();
	const ativos = new Set(opcoes.precode.centros.map((c) => c.id));
	const centros = [...new Set((Array.isArray(entrada.centros) ? entrada.centros : []).map(Number))].filter((c) => c > 0).sort((x, y) => x - y);
	const fora = centros.filter((c) => !ativos.has(c));
	if (fora.length) { problemas.push(`Cross-docking Precode: centro(s) de distribuição ${fora.join(', ')} não encontrado(s) ou inativo(s).`); return; }
	alteracoes.cross_docking = {
		empresa: empresa.filial, empresaNome: empresa.nome, integrar: sn(entrada.integrar), site_ativo: sn(entrada.site_ativo), sincronizar, saldo,
		saldo_fixo: Math.round(saldoFixo * 100) / 100, prazo_adicional: prazo, tipo_estoque: tipo, centros,
	};
	novos.cross_docking = `Filial ${empresa.nome} (${empresa.filial}) · ${regras.resumoCrossDocking(alteracoes.cross_docking)}`;
}

async function skusPrecode(entrada, problemas, alteracoes, novos, t) {
	const empresas = new Set((await consulta.empresasPrecode(t)).map((e) => e.filial));
	const itens = [];
	for (const i of Array.isArray(entrada.itens) ? entrada.itens : []) {
		const empresa = Number(i && i.empresa);
		const id = String((i && i.precode_id) || '').trim();
		if (!empresas.has(empresa)) { problemas.push(`IDs Precode: a filial ${empresa || '?'} não tem a integração Precode ativa.`); return; }
		if (!id || id.length > 20) { problemas.push('IDs Precode: informe o ID (até 20 caracteres) de cada linha.'); return; }
		if (!itens.some((x) => x.empresa === empresa && x.precode_id === id)) itens.push({ empresa, precode_id: id });
	}
	itens.sort((x, y) => x.empresa - y.empresa || x.precode_id.localeCompare(y.precode_id));
	alteracoes.skus_precode = { itens };
	novos.skus_precode = itens.length ? itens.map((i) => `filial ${i.empresa}: ${i.precode_id}`).join(', ') : 'Nenhum (remove os IDs)';
}

/** Valida e normaliza o corpo. `e` = consulta.estrutura(). */
async function lerAlteracoes(body, transaction) {
	const a = (body && body.alteracoes) || {};
	const e = await consulta.estrutura();
	const problemas = [];
	const alteracoes = {};
	const novos = {};
	for (const campo of Object.keys(regras.CAMPOS_CODIGO)) {
		if (!marcado(a[campo])) continue;
		if (campo === 'modelo' && !e.cad_prod.ID_MODELO) { problemas.push('Modelo: este banco não tem o modelo de produto.'); continue; }
		await campoCodigo(campo, a[campo], problemas, alteracoes, novos, transaction);
	}
	await subgrupoDoGrupo(alteracoes, novos, problemas, transaction);
	if (marcado(a.ativo)) {
		const v = String(a.ativo.valor || '').toUpperCase();
		if (!['S', 'N'].includes(v)) problemas.push('Situação: escolha Ativo ou Inativo.');
		else { alteracoes.ativo = v; novos.ativo = v === 'S' ? 'Ativo' : 'Inativo'; }
	}
	if (marcado(a.compra_automatica)) {
		if (!e.cad_prod.COMPRA_AUTOMATICA) problemas.push('Compra automática: este banco não tem a compra automática.');
		else await compraAutomatica(a.compra_automatica, problemas, alteracoes, novos, transaction);
	}
	if (marcado(a.estrutura)) await estruturaComponente(a.estrutura, problemas, alteracoes, novos, transaction);
	if (marcado(a.descricao)) {
		if (!e.grade) problemas.push('Descrição: este banco não tem as tabelas de grade.');
		else descricaoPersonalizada(a.descricao, problemas, alteracoes, novos);
	}
	if ((marcado(a.cross_docking) || marcado(a.skus_precode)) && !e.precode) problemas.push('Precode: a integração não está disponível neste banco.');
	else {
		if (marcado(a.cross_docking)) await crossDocking(a.cross_docking, problemas, alteracoes, novos, transaction);
		if (marcado(a.skus_precode)) await skusPrecode(a.skus_precode, problemas, alteracoes, novos, transaction);
	}
	if (!problemas.length && !Object.keys(alteracoes).length) problemas.push('Marque ao menos uma alteração (classificação, situação, compra automática, estrutura, descrição ou Precode).');
	return { problemas, alteracoes, novos };
}

module.exports = { lerAlteracoes, numero };
