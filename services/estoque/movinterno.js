const { QueryTypes } = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');
const estoque = require('./movimento');
const unidades = require('./unidades');
const { ErroEstoque } = require('./erro');

/*
 * MOVIMENTAÇÃO INTERNA (principal.movinterno + prod_movint + lotes_series_movint): serviço comum da transferência entre
 * setores (TIPO_MOV 'T', Compras e Estoque > Transferências entre setores) e da requisição (TIPO_MOV 'Q', Compras e
 * Estoque > Requisições). Regras do desktop: VENDAS/CadTransferenciaEntreSetores.pas, TransferenciaEntreSetores.pas,
 * Requisicoes.pas e CadRequisicoes.pas. O ESTOQUE é gravado SEMPRE pela rotina única (services/estoque/movimento.js); os lotes escolhidos
 * ficam em lotes_series_movint, gravados só pela rotina (reservarLotesMovint/apagarLotesMovint).
 *
 *   await ler(codigo, { transaction, travar })         cabeçalho, itens (com a unidade e o fator) e lotes escolhidos
 *   await gravar(dados, { transaction, req })          novo (sem codigo) ou alteração (só em aberto; a requisição também
 *                                                      "aguardando entrada de saldo"): cabeçalho, itens e lotes (tudo
 *                                                      regravado, como o desktop); devolve { codigo, lotes, avisos }.
 *                                                      Q: sem setor da baixa (ORIGEM 0, como o desktop) e sem lotes, que
 *                                                      são escolhidos ao efetuar (definirBaixa)
 *   await definirBaixa(codigo, { transaction, req, setor, itens })   Q, antes de efetuar: grava o setor da baixa em ORIGEM
 *                                                      e os lotes escolhidos nele (itens: [{ produto, quantidade, lotes }])
 *   await aguardar(codigo, { transaction, marcar })     Q: A → R ("Aguardando entrada de saldo", DATA_AGUARDANDO = hoje) ou
 *                                                      R → A (marcar = false)
 *   await efetuar(codigo, { transaction, req, responsavel, liberarNegativo, indice })
 *       T: para cada item, saída na origem e entrada no destino (mvto TIPO 'T', CHAVE = código, ITEM sequencial);
 *       Q: só a saída na origem (mvto TIPO 'Q'). Quantidade na unidade do item (fator da unid_prod pela sigla), lotes
 *       reservados aplicados na saída e na entrada, custo médio atual (× índice no indexado) gravado no item e no
 *       movimento; cabeçalho E com a data de hoje e o responsável. Tudo na transação de quem chama.
 *   await estornar(codigo, { transaction, req, responsavel, motivo, liberarNegativo })
 *       E → X: lançamentos inversos dos movimentos gravados (T: entrada na origem e saída no destino; Q: entrada na
 *       origem), com o mesmo TIPO, a mesma unidade/fator e os mesmos lotes, ITEM depois dos originais e o complemento
 *       "ESTORNO DA TRANSFERÊNCIA N". Os movimentos originais ficam (o kardex mostra a ida e a volta). O desktop marcava
 *       os originais como cancelados (CANCELADA = 'S') e acertava o saldo sem movimento; aqui o estorno é movimento.
 *   await cancelar(codigo, { transaction, responsavel })   A (e R na requisição) → C (não mexe no estoque; os lotes
 *                                                      escolhidos ficam, como o desktop)
 *   await copiar(codigo, { transaction, req, historico })   nova em aberto com os itens (inclusive a OP de cada um) e os
 *                                                      lotes; lote sem saldo na origem → cópia sem os lotes, com aviso.
 *                                                      Q: sem o setor da baixa e sem lotes
 *   unidadeDoItem(unidadesDoProduto, sigla)            unidade da unid_prod pela sigla (como o desktop), ou null
 */

const numero = (v) => Number(v) || 0;
const arred = (v, casas = 7) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;
const texto = (v) => String(v ?? '').trim();
const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const MAX_HISTORICO = 1000;
const ROTULO_TIPO = { T: 'transferência', Q: 'requisição' };
const DOCUMENTO = { T: 'TRANSFERENCIA', Q: 'REQUISICAO' };
// Situações em que a movimentação ainda não mexeu no estoque (pode ser alterada, efetuada e cancelada): a requisição
// também em R ("Aguardando entrada de saldo", marcador manual do desktop)
const ABERTAS = { T: ['A'], Q: ['A', 'R'] };
const aberta = (tipo, situacao) => (ABERTAS[tipo] || ['A']).includes(situacao);
const textoAberta = (tipo) => (tipo === 'Q' ? 'em aberto (ou aguardando entrada de saldo)' : 'em aberto');

/*
 * Colunas opcionais da movinterno (scripts_banco/script_movinterno_datas_recebedor.sql): DATA_REQUISICAO (o banco
 * preenche ao gravar), DATA_TRANSFERENCIA (ao efetuar), DATA_IMPRESSAO (1ª impressão; 31/12/1899 = antiga marcada
 * como impressa) e RECEBEDOR_ID (quem recebeu, pelo bip da requisição). Só são gravadas e lidas nas empresas que já
 * têm a coluna; nas demais tudo segue como antes. A lista de cada empresa é relida a cada 10 minutos (o script pode
 * ser aplicado com a API no ar); se a consulta falhar, vale "nenhuma" sem guardar.
 */
const OPCIONAIS = ['DATA_REQUISICAO', 'DATA_TRANSFERENCIA', 'DATA_IMPRESSAO', 'RECEBEDOR_ID'];
const VALIDADE_OPCIONAIS = 10 * 60 * 1000;
const cacheOpcionais = bancoEmpresa.porEmpresa(() => ({ colunas: null, em: 0 }));

/** Conjunto das colunas opcionais da movinterno que existem na empresa atual. seq = sequelize (ou transaction.sequelize). */
async function colunasOpcionais(seq, transaction) {
	const c = cacheOpcionais();
	if (c.colunas && Date.now() - c.em < VALIDADE_OPCIONAIS) return c.colunas;
	try {
		const linhas = await seq.query(`SELECT COLUMN_NAME nome FROM information_schema.COLUMNS
			WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'movinterno' AND COLUMN_NAME IN (:nomes)`,
		{ replacements: { banco: `${bancoEmpresa.prefixo()}_principal`, nomes: OPCIONAIS }, type: QueryTypes.SELECT, ...(transaction ? { transaction } : {}) });
		c.colunas = new Set((linhas || []).map((l) => String(l.nome).toUpperCase()));
		c.em = Date.now();
		return c.colunas;
	} catch (e) {
		return new Set();
	}
}

/**
 * Marca a data e hora da impressão (1ª impressão real: não sobrescreve, só troca a data simbólica de 31/12/1899 das
 * antigas). Devolve quantas foram marcadas (0 quando a empresa não tem a coluna).
 */
async function marcarImpressao(seq, codigos, { transaction } = {}) {
	const lista = [...new Set((codigos || []).map(numero).filter(Boolean))];
	if (!lista.length || !(await colunasOpcionais(seq, transaction)).has('DATA_IMPRESSAO')) return 0;
	const [r] = await seq.query(`UPDATE \`${bancoEmpresa.prefixo()}_principal\`.movinterno SET DATA_IMPRESSAO = NOW()
		WHERE CODIGO IN (:lista) AND (DATA_IMPRESSAO IS NULL OR DATA_IMPRESSAO < '1900-01-01')`, { replacements: { lista }, ...(transaction ? { transaction } : {}) });
	return numero(r && (r.affectedRows ?? r.changedRows));
}

/**
 * Reimprimir: volta DATA_IMPRESSAO para NULL e o serviço de impressão (imprimir_requisicao.exe) imprime a requisição de
 * novo. Só transferência (TIPO_MOV 'T'). Devolve quantas foram alteradas (0 sem a coluna ou quando já estava
 * aguardando a impressão).
 */
async function desmarcarImpressao(seq, codigo, { transaction } = {}) {
	codigo = numero(codigo);
	if (!codigo || !(await colunasOpcionais(seq, transaction)).has('DATA_IMPRESSAO')) return 0;
	const [r] = await seq.query(`UPDATE \`${bancoEmpresa.prefixo()}_principal\`.movinterno SET DATA_IMPRESSAO = NULL
		WHERE CODIGO = :codigo AND TIPO_MOV = 'T' AND DATA_IMPRESSAO IS NOT NULL`, { replacements: { codigo }, ...(transaction ? { transaction } : {}) });
	return numero(r && (r.affectedRows ?? r.changedRows));
}

function ambiente(transaction) {
	if (!transaction || !transaction.sequelize) throw new Error('A movimentação interna exige uma transação.');
	const seq = transaction.sequelize;
	const prefixo = bancoEmpresa.prefixo();
	return {
		PRI: `\`${prefixo}_principal\``, PUB: `\`${prefixo}_publico\``,
		q: (sql, replacements = {}) => seq.query(sql, { replacements, type: QueryTypes.SELECT, transaction }),
		exec: (sql, replacements = {}) => seq.query(sql, { replacements, transaction }),
		inserir: async (sql, replacements = {}) => {
			const [id] = await seq.query(sql, { replacements, type: QueryTypes.INSERT, transaction });
			return id;
		},
	};
}

/** Unidade do item pela sigla (o desktop lê unid_prod por produto + sigla); null quando a sigla não é do produto. */
function unidadeDoItem(lista, sigla) {
	const s = texto(sigla).toUpperCase();
	// Produto sem nenhuma unidade cadastrada: vale a sigla do item com fator 1 (como o acerto e a nota fazem com UND)
	if (!(lista || []).length) return { id: 0, item: 0, sigla: texto(sigla).slice(0, 5) || 'UND', fator_qtde: 1, fator_val: 1, fracionavel: 'S', sem_cadastro: true };
	return lista.find((u) => texto(u.sigla).toUpperCase() === s) || null;
}

async function ler(codigo, { transaction, travar = false } = {}) {
	const amb = ambiente(transaction);
	codigo = numero(codigo);
	const [cab] = await amb.q(`SELECT CODIGO codigo, DATE_FORMAT(DATA_MOV, '%Y-%m-%d') data_mov, REQUERENTE requerente,
			IF(DATA_EFETUACAO > '1900-01-01', DATE_FORMAT(DATA_EFETUACAO, '%Y-%m-%d'), NULL) data_efetuacao, RESPONSAVEL responsavel,
			CENTRO_CUSTO centro_custo, IFNULL(ORIGEM, 0) origem, IFNULL(DESTINO, 0) destino, HISTORICO historico, SITUACAO situacao,
			TIPO_MOV tipo_mov, PEDIDO_ID pedido, PRODUCAO_ID producao,
			IF(DATA_AGUARDANDO > '1900-01-01', DATE_FORMAT(DATA_AGUARDANDO, '%Y-%m-%d'), NULL) data_aguardando
		FROM ${amb.PRI}.movinterno WHERE CODIGO = :codigo${travar ? ' FOR UPDATE' : ''}`, { codigo });
	if (!cab) return null;
	const itens = await amb.q(`SELECT pm.ID id, pm.ITEM item, pm.PRODUTO produto, pm.QUANTIDADE quantidade, pm.CUSTO custo, TRIM(pm.UNIDADE) unidade,
			IFNULL(pm.ORDEM_PRODUCAO_ID, 0) ordem_producao, TRIM(p.DESCRICAO) descricao, IF(p.CONTR_LOTE_SERIE = 'S', 'S', 'N') controla_lote,
			IF(p.CODIGO IS NULL, 'X', IF(p.ATIVO = 'N', 'N', 'S')) ativo, p.MARCA marca, p.GRUPO grupo, p.CUSTO_MEDIO custo_medio, p.ULT_CUSTO ult_custo, p.INDEXADO indexado
		FROM ${amb.PRI}.prod_movint pm LEFT JOIN ${amb.PUB}.cad_prod p ON p.CODIGO = pm.PRODUTO
		WHERE pm.CODIGO = :codigo ORDER BY pm.ITEM, pm.ID`, { codigo });
	const lotes = await amb.q(`SELECT l.PRODUTO produto, l.LOTE_SERIE lote_serie, l.QUANTIDADE quantidade, TRIM(ls.LOTE) lote, TRIM(ls.SERIE) serie,
			IF(ls.DATA_VALID > '1900-01-01', DATE_FORMAT(ls.DATA_VALID, '%Y-%m-%d'), NULL) validade
		FROM ${amb.PRI}.lotes_series_movint l LEFT JOIN ${amb.PUB}.lotes_series ls ON ls.CODIGO = l.LOTE_SERIE
		WHERE l.CODIGO = :codigo ORDER BY l.PRODUTO, ls.DATA_VALID, ls.LOTE, ls.SERIE, l.LOTE_SERIE`, { codigo });
	const uns = await unidades.doProdutos(transaction.sequelize, itens.map((i) => i.produto), { transaction });
	for (const it of itens) {
		it.quantidade = arred(it.quantidade);
		it.custo = arred(it.custo);
		it.unidades = uns.get(numero(it.produto)) || [];
		it.unidade_info = unidadeDoItem(it.unidades, it.unidade);
		it.lotes = lotes.filter((l) => numero(l.produto) === numero(it.produto)).map((l) => ({ ...l, quantidade: arred(l.quantidade) }));
	}
	return { ...cab, historico: texto(cab.historico), itens };
}

/**
 * Grava o cabeçalho, os itens e os lotes. dados = { codigo?, tipoMov, dataMov, requerente, centroCusto, origem, destino,
 * pedido, producao, historico, itens: [{ produto, quantidade, unidade, custo, ordemProducao, lotes }] }. A validação dos
 * campos é de quem chama (controller); aqui só a situação (alterar só em aberto) e os lotes (pela rotina).
 */
async function gravar(dados, { transaction, req, exigirLotes = true } = {}) {
	const amb = ambiente(transaction);
	const tipoMov = dados.tipoMov === 'Q' ? 'Q' : 'T';
	const cab = {
		data: dados.dataMov || hoje(), requerente: numero(dados.requerente), centro: numero(dados.centroCusto),
		// Requisição: o setor da baixa só é escolhido ao efetuar (o desktop grava ORIGEM = 0 ao incluir e ao alterar)
		origem: tipoMov === 'Q' ? 0 : numero(dados.origem) || null, destino: numero(dados.destino) || null, pedido: numero(dados.pedido), producao: numero(dados.producao),
		historico: texto(dados.historico).slice(0, MAX_HISTORICO), tipo: tipoMov,
	};
	let codigo = numero(dados.codigo);
	if (codigo) {
		const [atual] = await amb.q(`SELECT SITUACAO, TIPO_MOV FROM ${amb.PRI}.movinterno WHERE CODIGO = :codigo FOR UPDATE`, { codigo });
		if (!atual) throw new ErroEstoque(404, `A ${ROTULO_TIPO[tipoMov]} ${codigo} não existe.`);
		if (atual.TIPO_MOV !== tipoMov) throw new ErroEstoque(409, `O registro ${codigo} não é uma ${ROTULO_TIPO[tipoMov]}.`);
		if (!aberta(tipoMov, atual.SITUACAO)) throw new ErroEstoque(409, `A ${ROTULO_TIPO[tipoMov]} ${codigo} não está ${textoAberta(tipoMov)} e não pode ser alterada.`);
		await amb.exec(`UPDATE ${amb.PRI}.movinterno SET DATA_MOV = :data, REQUERENTE = :requerente, CENTRO_CUSTO = :centro, ORIGEM = :origem,
			DESTINO = :destino, PEDIDO_ID = :pedido, PRODUCAO_ID = :producao, HISTORICO = :historico WHERE CODIGO = :codigo`, { ...cab, codigo });
		await amb.exec(`DELETE FROM ${amb.PRI}.prod_movint WHERE CODIGO = :codigo`, { codigo });
	} else {
		codigo = await amb.inserir(`INSERT INTO ${amb.PRI}.movinterno (DATA_MOV, REQUERENTE, DATA_EFETUACAO, RESPONSAVEL, CENTRO_CUSTO, ORIGEM, DESTINO,
				HISTORICO, SITUACAO, TIPO_MOV, SINCRONIZADO, PEDIDO_ID, PRODUCAO_ID, DATA_AGUARDANDO)
			VALUES (:data, :requerente, '0000-00-00', 0, :centro, :origem, :destino, :historico, 'A', :tipo, 0, :pedido, :producao, '0000-00-00')`, cab);
		if (!codigo) throw new Error('Não foi possível obter o código da movimentação interna gravada.');
	}
	const itens = Array.isArray(dados.itens) ? dados.itens : [];
	for (const [i, it] of itens.entries()) {
		await amb.exec(`INSERT INTO ${amb.PRI}.prod_movint (CODIGO, ITEM, PRODUTO, QUANTIDADE, CUSTO, UNIDADE, TIPO_MOV, SINCRONIZADO, ORDEM_PRODUCAO_ID)
			VALUES (:codigo, :item, :produto, :quantidade, :custo, :unidade, :tipo, 0, :op)`, {
			codigo, item: i + 1, produto: numero(it.produto), quantidade: arred(it.quantidade), custo: arred(it.custo),
			unidade: texto(it.unidade).slice(0, 5), tipo: tipoMov, op: numero(it.ordemProducao) || null,
		});
	}
	// Lotes escolhidos no setor de origem (validados como saída da origem e regravados), pela rotina única
	// (exigirLotes = false, só na cópia sem lotes: os itens sem lotes ficam de fora da conferência e são escolhidos ao alterar)
	// (requisição: nenhum lote antes de efetuar; a chamada só apaga os que houver)
	const daReserva = tipoMov === 'Q' ? [] : exigirLotes ? itens : itens.filter((it) => Array.isArray(it.lotes));
	const reserva = await estoque.reservarLotesMovint({
		codigo, origem: cab.origem,
		itens: daReserva.map((it) => ({ produto: numero(it.produto), quantidade: arred(it.quantidade), lotes: Array.isArray(it.lotes) ? it.lotes : undefined })),
	}, { transaction, req });
	return { codigo, lotes: reserva.lotes || [], avisos: reserva.avisos || [] };
}

/** Pontas do movimento de cada tipo: T = saída na origem e entrada no destino; Q = saída na origem. */
const pontas = (mov) => (mov.tipo_mov === 'Q' ? [{ entSai: 'S', setor: mov.origem }] : [{ entSai: 'S', setor: mov.origem }, { entSai: 'E', setor: mov.destino }]);

/**
 * recebedor: usuário (cad_vend) que recebeu a transferência no destino (bip do código de barras da requisição);
 * gravado em RECEBEDOR_ID quando a empresa tem a coluna. DATA_TRANSFERENCIA (data e hora) é gravada em toda
 * efetivação quando a coluna existe; o estorno e o cancelamento não mexem nela (como o desktop).
 */
async function efetuar(codigo, { transaction, req, responsavel, liberarNegativo = [], indice = 0, casasQtde, recebedor = 0 } = {}) {
	const amb = ambiente(transaction);
	const mov = await ler(codigo, { transaction, travar: true });
	if (!mov) throw new ErroEstoque(404, `A movimentação interna ${codigo} não existe.`);
	const rotulo = ROTULO_TIPO[mov.tipo_mov] || 'movimentação';
	if (!aberta(mov.tipo_mov, mov.situacao)) throw new ErroEstoque(409, `A ${rotulo} ${mov.codigo} não está ${textoAberta(mov.tipo_mov)}: só é possível efetuar uma ${rotulo} ${textoAberta(mov.tipo_mov)}.`);
	if (!mov.origem) throw new ErroEstoque(422, mov.tipo_mov === 'Q' ? `A ${rotulo} ${mov.codigo} não tem o setor da baixa.` : `A ${rotulo} ${mov.codigo} não tem o setor de origem.`);
	if (mov.tipo_mov === 'T' && !mov.destino) throw new ErroEstoque(422, `A ${rotulo} ${mov.codigo} não tem o setor de destino.`);
	if (!mov.itens.length) throw new ErroEstoque(422, `A ${rotulo} ${mov.codigo} não tem produtos.`);
	const problemas = [];
	const movimentos = [];
	const custos = [];
	mov.itens.forEach((it, i) => {
		const u = it.unidade_info;
		const nome = `${it.produto}${it.descricao ? ` - ${it.descricao}` : ''}`;
		if (it.ativo === 'X') { problemas.push(`O produto ${it.produto} não existe mais.`); return; }
		if (!u) { problemas.push(`O produto ${nome} não tem a unidade ${it.unidade || '(vazia)'}: altere a ${rotulo} e escolha uma unidade do produto.`); return; }
		if (it.controla_lote === 'S' && !it.lotes.length) {
			problemas.push(mov.tipo_mov === 'Q' ? `O produto ${nome} controla lote/série: escolha os lotes no setor da baixa.` : `O produto ${nome} controla lote/série e a ${rotulo} não tem os lotes escolhidos: altere a ${rotulo} e escolha os lotes no setor de origem.`);
			return;
		}
		const custo = unidades.custoDoMovimento(it, { indice });
		custos.push({ id: it.id, custo: custo.custoMedio });
		const lotes = it.controla_lote === 'S' ? it.lotes.map((l) => ({ loteSerie: numero(l.lote_serie), quantidade: arred(l.quantidade) })) : undefined;
		for (const p of pontas(mov)) {
			movimentos.push({
				tipo: mov.tipo_mov, chave: mov.codigo, item: i + 1, entSai: p.entSai, produto: numero(it.produto), setor: numero(p.setor),
				quantidade: it.quantidade, unidade: u.sigla, itemUnid: numero(u.item), fatorQtde: numero(u.fator_qtde) || 1, fatorVal: numero(u.fator_val) || 1,
				custoMedio: custo.custoMedio, ultCusto: custo.ultCusto, ...(casasQtde !== undefined ? { casasQtde } : {}),
				documento: { tipo: DOCUMENTO[mov.tipo_mov], chave: mov.codigo, item: i + 1 }, ...(lotes ? { lotes } : {}),
			});
		}
	});
	if (problemas.length) throw new ErroEstoque(422, problemas.join(' '), problemas.map((motivo) => ({ motivo })));
	const gravados = await estoque.movimentarVarios(movimentos, { transaction, req, liberarNegativo });
	// Custo médio atual no item, como o desktop grava ao efetuar (só depois de o estoque ter sido gravado)
	for (const c of custos) await amb.exec(`UPDATE ${amb.PRI}.prod_movint SET CUSTO = :custo WHERE ID = :id`, c);
	const opcionais = await colunasOpcionais(transaction.sequelize, transaction);
	const extras = [];
	if (opcionais.has('DATA_TRANSFERENCIA')) extras.push(', DATA_TRANSFERENCIA = NOW()');
	if (numero(recebedor) > 0 && opcionais.has('RECEBEDOR_ID')) extras.push(', RECEBEDOR_ID = :recebedor');
	await amb.exec(`UPDATE ${amb.PRI}.movinterno SET SITUACAO = 'E', DATA_EFETUACAO = :hoje, RESPONSAVEL = :responsavel${extras.join('')} WHERE CODIGO = :codigo`,
		{ hoje: hoje(), responsavel: numero(responsavel), codigo: mov.codigo, ...(numero(recebedor) > 0 ? { recebedor: numero(recebedor) } : {}) });
	return {
		codigo: mov.codigo,
		movimentos: gravados.map((g, i) => ({ ...movimentos[i], mvto: g.codigo, saldoAntes: g.saldoAntes, saldoDepois: g.saldoDepois })),
		avisos: [...new Set(gravados.flatMap((g) => g.avisos || []))],
	};
}

async function estornar(codigo, { transaction, req, responsavel, motivo, liberarNegativo = [] } = {}) {
	const amb = ambiente(transaction);
	const mov = await ler(codigo, { transaction, travar: true });
	if (!mov) throw new ErroEstoque(404, `A movimentação interna ${codigo} não existe.`);
	const rotulo = ROTULO_TIPO[mov.tipo_mov] || 'movimentação';
	if (mov.situacao !== 'E') throw new ErroEstoque(409, `A ${rotulo} ${mov.codigo} não está efetuada: só é possível estornar uma ${rotulo} efetuada.`);
	const complemento = `ESTORNO DA ${rotulo.toUpperCase()} ${mov.codigo}`;
	const originais = await amb.q(`SELECT CODIGO codigo, ITEM item, ENT_SAI ent_sai, PRODUTO produto, SETOR setor, QUANTIDADE quantidade, FATOR_QTDE fator,
			FATOR_VAL fator_val, TRIM(UNIDADE) unidade, ITEM_UNID item_unid, CUSTO_MEDIO custo_medio, ULT_CUSTO ult_custo
		FROM ${amb.PRI}.mvto_produtos WHERE CHAVE_MVTO = :codigo AND TIPO = :tipo AND CANCELADA = 'N' AND IFNULL(COMPLEMENTO, '') NOT LIKE 'ESTORNO DA %'
		ORDER BY ITEM, ENT_SAI DESC`, { codigo: mov.codigo, tipo: mov.tipo_mov });
	if (!originais.length) throw new ErroEstoque(422, `A ${rotulo} ${mov.codigo} não tem movimentos de estoque para estornar (pode ter sido estornada pelo MaestriaTech desktop).`);
	const [maior] = await amb.q(`SELECT IFNULL(MAX(ITEM), 0) n FROM ${amb.PRI}.mvto_produtos WHERE CHAVE_MVTO = :codigo AND TIPO = :tipo`, { codigo: mov.codigo, tipo: mov.tipo_mov });
	const deslocamento = numero(maior && maior.n);
	const controla = new Map(mov.itens.map((it) => [numero(it.produto), it]));
	const movimentos = [];
	for (const o of originais) {
		const fator = numero(o.fator) || 1;
		const it = controla.get(numero(o.produto));
		let lotes;
		if (it && it.controla_lote === 'S') {
			const daPonta = await amb.q(`SELECT LOTE_SERIE lote_serie, ABS(QUANTIDADE) quantidade FROM ${amb.PRI}.mvto_lotes_series
				WHERE CHAVE_MVTO = :chave AND ITEM = :item AND TIPO = :tipo AND (SETOR IS NULL OR SETOR = 0 OR (SETOR = :setor AND (ENT_SAI IS NULL OR ENT_SAI = :entSai)))`,
			{ chave: mov.codigo, item: o.item, tipo: mov.tipo_mov, setor: o.setor, entSai: o.ent_sai });
			const fonte = daPonta.length ? daPonta : it.lotes;
			lotes = fonte.map((l) => ({ loteSerie: numero(l.lote_serie), quantidade: arred(l.quantidade) }));
		}
		movimentos.push({
			tipo: mov.tipo_mov, chave: mov.codigo, item: deslocamento + numero(o.item), entSai: o.ent_sai === 'S' ? 'E' : 'S', produto: numero(o.produto), setor: numero(o.setor),
			// Mesma unidade e fator do movimento estornado, para devolver exatamente a quantidade
			quantidade: arred(numero(o.quantidade) / fator), unidade: o.unidade || 'UND', itemUnid: numero(o.item_unid), fatorQtde: fator, fatorVal: numero(o.fator_val) || 1,
			custoMedio: numero(o.custo_medio), ultCusto: numero(o.ult_custo), complemento: `${complemento}${motivo ? ': ' + texto(motivo) : ''}`.slice(0, 255),
			documento: { tipo: DOCUMENTO[mov.tipo_mov], chave: mov.codigo, item: deslocamento + numero(o.item) }, ...(lotes ? { lotes } : {}),
		});
	}
	const gravados = await estoque.movimentarVarios(movimentos, { transaction, req, liberarNegativo, observacao: complemento });
	const nota = `Estornada em ${hoje().split('-').reverse().join('/')}: ${texto(motivo)}`;
	const historico = `${mov.historico}${mov.historico ? '\n' : ''}${nota}`.slice(0, MAX_HISTORICO);
	await amb.exec(`UPDATE ${amb.PRI}.movinterno SET SITUACAO = 'X', DATA_EFETUACAO = :hoje, RESPONSAVEL = :responsavel, HISTORICO = :historico WHERE CODIGO = :codigo`,
		{ hoje: hoje(), responsavel: numero(responsavel), historico, codigo: mov.codigo });
	return {
		codigo: mov.codigo, historico,
		movimentos: gravados.map((g, i) => ({ ...movimentos[i], mvto: g.codigo, saldoAntes: g.saldoAntes, saldoDepois: g.saldoDepois })),
		avisos: [...new Set(gravados.flatMap((g) => g.avisos || []))],
	};
}

async function cancelar(codigo, { transaction, responsavel } = {}) {
	const amb = ambiente(transaction);
	const [m] = await amb.q(`SELECT CODIGO, SITUACAO, TIPO_MOV FROM ${amb.PRI}.movinterno WHERE CODIGO = :codigo FOR UPDATE`, { codigo: numero(codigo) });
	if (!m) throw new ErroEstoque(404, `A movimentação interna ${codigo} não existe.`);
	const rotulo = ROTULO_TIPO[m.TIPO_MOV] || 'movimentação';
	if (!aberta(m.TIPO_MOV, m.SITUACAO)) throw new ErroEstoque(409, `A ${rotulo} ${m.CODIGO} não está ${textoAberta(m.TIPO_MOV)}: só é possível cancelar uma ${rotulo} ${textoAberta(m.TIPO_MOV)} (a efetuada é estornada).`);
	await amb.exec(`UPDATE ${amb.PRI}.movinterno SET SITUACAO = 'C', DATA_EFETUACAO = :hoje, RESPONSAVEL = :responsavel WHERE CODIGO = :codigo`,
		{ hoje: hoje(), responsavel: numero(responsavel), codigo: m.CODIGO });
	return { codigo: numero(m.CODIGO) };
}

/**
 * Requisição (Q) antes de efetuar: grava o setor da baixa (ORIGEM, como o desktop ao efetuar) e os lotes escolhidos nele,
 * validados pela rotina única como saída do setor. itens: [{ produto, quantidade, lotes }] (os da requisição; quem chama
 * confere). Na mesma transação do efetuar: se ele falhar, o setor e os lotes voltam ao que eram.
 */
async function definirBaixa(codigo, { transaction, req, setor, itens = [] } = {}) {
	const amb = ambiente(transaction);
	const [m] = await amb.q(`SELECT CODIGO, SITUACAO, TIPO_MOV FROM ${amb.PRI}.movinterno WHERE CODIGO = :codigo FOR UPDATE`, { codigo: numero(codigo) });
	if (!m) throw new ErroEstoque(404, `A requisição ${codigo} não existe.`);
	if (m.TIPO_MOV !== 'Q') throw new ErroEstoque(409, `O registro ${m.CODIGO} não é uma requisição.`);
	if (!aberta('Q', m.SITUACAO)) throw new ErroEstoque(409, `A requisição ${m.CODIGO} não está ${textoAberta('Q')}.`);
	if (!numero(setor)) throw new ErroEstoque(422, 'Escolha o setor da baixa.');
	await amb.exec(`UPDATE ${amb.PRI}.movinterno SET ORIGEM = :setor WHERE CODIGO = :codigo`, { setor: numero(setor), codigo: numero(m.CODIGO) });
	const reserva = await estoque.reservarLotesMovint({
		codigo: numero(m.CODIGO), origem: numero(setor),
		itens: itens.map((it) => ({ produto: numero(it.produto), quantidade: arred(it.quantidade), lotes: Array.isArray(it.lotes) ? it.lotes : undefined })),
	}, { transaction, req });
	return { codigo: numero(m.CODIGO), lotes: reserva.lotes || [], avisos: reserva.avisos || [] };
}

/** Requisição: marca (A → R, DATA_AGUARDANDO = hoje) ou desmarca (R → A) "Aguardando entrada de saldo". Não mexe no estoque. */
async function aguardar(codigo, { transaction, marcar = true } = {}) {
	const amb = ambiente(transaction);
	const [m] = await amb.q(`SELECT CODIGO, SITUACAO, TIPO_MOV FROM ${amb.PRI}.movinterno WHERE CODIGO = :codigo FOR UPDATE`, { codigo: numero(codigo) });
	if (!m) throw new ErroEstoque(404, `A requisição ${codigo} não existe.`);
	if (m.TIPO_MOV !== 'Q') throw new ErroEstoque(409, `O registro ${m.CODIGO} não é uma requisição.`);
	const de = marcar ? 'A' : 'R';
	if (m.SITUACAO !== de) {
		throw new ErroEstoque(409, marcar
			? `A requisição ${m.CODIGO} não está em aberto: só a requisição em aberto pode ficar aguardando entrada de saldo.`
			: `A requisição ${m.CODIGO} não está aguardando entrada de saldo.`);
	}
	await amb.exec(`UPDATE ${amb.PRI}.movinterno SET SITUACAO = :para, DATA_AGUARDANDO = :data WHERE CODIGO = :codigo`,
		{ para: marcar ? 'R' : 'A', data: marcar ? hoje() : '0000-00-00', codigo: numero(m.CODIGO) });
	return { codigo: numero(m.CODIGO), situacao: marcar ? 'R' : 'A' };
}

async function copiar(codigo, { transaction, req, historico } = {}) {
	const mov = await ler(codigo, { transaction });
	if (!mov) throw new ErroEstoque(404, `A movimentação interna ${codigo} não existe.`);
	const rotulo = ROTULO_TIPO[mov.tipo_mov] || 'movimentação';
	const dados = {
		tipoMov: mov.tipo_mov, dataMov: hoje(), requerente: mov.requerente, centroCusto: mov.centro_custo, origem: mov.origem, destino: mov.destino,
		pedido: mov.pedido, producao: mov.producao,
		historico: historico || `Cópia da ${rotulo} ${mov.codigo}: ${mov.historico}`,
		itens: mov.itens.map((it) => ({ produto: it.produto, quantidade: it.quantidade, unidade: it.unidade, custo: it.custo, ordemProducao: it.ordem_producao, lotes: it.controla_lote === 'S' && it.lotes.length ? it.lotes.map((l) => ({ lote_serie_id: l.lote_serie, quantidade: l.quantidade })) : undefined })),
	};
	// Requisição: a cópia nasce sem o setor da baixa e sem lotes (escolhidos ao efetuar)
	if (mov.tipo_mov === 'Q') {
		dados.origem = 0;
		dados.itens.forEach((it) => { delete it.lotes; });
		return gravar(dados, { transaction, req, exigirLotes: false });
	}
	const avisos = [];
	// Savepoint: lote que não tem mais saldo na origem (ex.: a transferência copiada já foi efetuada) faz a cópia sair sem os lotes
	const comLotes = dados.itens.some((it) => it.lotes);
	if (comLotes) {
		const sq = transaction.sequelize;
		const sp = await sq.transaction({ transaction });
		try {
			const r = await gravar(dados, { transaction: sp, req, exigirLotes: false });
			await sp.commit();
			return { ...r, avisos: [...avisos, ...r.avisos] };
		} catch (erro) {
			await sp.rollback();
			if (!(erro instanceof ErroEstoque) || erro.status !== 422) throw erro;
			avisos.push(`Os lotes/séries não foram copiados (${erro.message}): altere a nova ${rotulo} e escolha os lotes no setor de origem.`);
			dados.itens.forEach((it) => { delete it.lotes; });
		}
	}
	const r = await gravar(dados, { transaction, req, exigirLotes: false });
	return { ...r, avisos: [...avisos, ...r.avisos] };
}

module.exports = {
	ler, gravar, efetuar, estornar, cancelar, copiar, definirBaixa, aguardar, unidadeDoItem, pontas, aberta, MAX_HISTORICO, colunasOpcionais, marcarImpressao, desmarcarImpressao, OPCIONAIS,
	_teste: { limparOpcionais: () => Object.assign(cacheOpcionais(), { colunas: null, em: 0 }) },
};
