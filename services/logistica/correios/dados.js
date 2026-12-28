const b = require('../../financeiro/baixa/banco');
const { r2 } = require('./regras');

/*
 * Leituras e gravações da etiqueta dos Correios. A etiqueta fica em codigo_rastreamento, uma linha por pré-postagem
 * (a mais nova vale; as anteriores ficam como histórico). O acesso vem do contrato do cliente
 * (integracao_cliente_correio_api ativo) ou da empresa da nota (empresas).
 */

const texto = (v) => String(Buffer.isBuffer(v) ? v.toString('latin1') : v ?? '').trim();
const n = (v) => Number(v) || 0;
const DATA_HORA = (c) => `IF(${c} > '1900-01-01', DATE_FORMAT(${c}, '%Y-%m-%d %H:%i:%s'), '')`;

/** Nota com destinatário, embalagem e itens; null se não existe. */
async function nota(codigo) {
	const [l] = await b.consultar(`
		SELECT nf.CODIGO codigo, nf.FILIAL filial, nf.NUMERO_NF numero, TRIM(s.NOME) serie, nf.CLI_FOR cli_for, nf.CODIGO_CLI_FOR cliente, nf.VEND1 vendedor, nf.CANCELADA cancelada,
		       nf.SITUACAO_NFE situacao, TRIM(nf.CHAVE_NFE) chave, nf.TRANSPORTADORA transportadora, TRIM(COALESCE(NULLIF(TRIM(t.NOME_FANTASIA), ''), t.RAZAO_SOCIAL)) transportadora_nome,
		       nf.PESO_BRUTO peso, nf.TOTAL_PRODUTOS total_produtos, tr.ENT_SAI ent_sai, nf.ENDERECO_CLI_FOR logradouro, nf.NUMERO_CLI_FOR numero_end, nf.COMPLEMENTO_CLI_FOR complemento,
		       nf.BAIRRO_CLI_FOR bairro, nf.CIDADE_CLI_FOR cidade, nf.ESTADO_CLI_FOR uf, nf.CEP_CLI_FOR cep, nf.NOME_DESTINATARIO nome_dest, nf.CPFCNPJ_DESTINATARIO doc_dest,
		       nf.EMAIL_DESTINATARIO email_dest, nf.TIPO_EMBALAGEM_CORREIOS tipo, nf.ALTURA_EMBALAGEM_CORREIOS altura, nf.LARGURA_EMBALAGEM_CORREIOS largura,
		       nf.COMPRIMENTO_EMBALAGEM_CORREIOS comprimento, nf.DIAMETRO_EMBALAGEM_CORREIOS diametro, nf.SERVICO_ADICIONAL_CORREIOS adicional, nf.DECLARAR_VALOR_CORREIOS declarar,
		       IF(nf.CLI_FOR = 'F', f.RAZAO_SOCIAL, c.NOME) nome, IF(nf.CLI_FOR = 'F', f.CNPJ, c.CPF) documento, IF(nf.CLI_FOR = 'F', f.email, c.EMAIL) email
		  FROM ${b.PRI()}.cad_nf nf
		  LEFT JOIN ${b.PRI()}.series s ON s.CODIGO = nf.SERIE
		  LEFT JOIN ${b.PRI()}.transacoes tr ON tr.CODIGO = nf.TRANSACAO AND tr.FILIAL = nf.FILIAL
		  LEFT JOIN ${b.PUB()}.cad_forn t ON t.CODIGO = nf.TRANSPORTADORA AND nf.TRANSPORTADORA > 0
		  LEFT JOIN ${b.PUB()}.cad_clie c ON nf.CLI_FOR <> 'F' AND c.CODIGO = nf.CODIGO_CLI_FOR
		  LEFT JOIN ${b.PUB()}.cad_forn f ON nf.CLI_FOR = 'F' AND f.CODIGO = nf.CODIGO_CLI_FOR
		 WHERE nf.CODIGO = :codigo`, { codigo: n(codigo) });
	if (!l) return null;
	const itens = await b.consultar(`SELECT COALESCE(NULLIF(TRIM(p.DESCRICAO), ''), CONCAT('Produto ', m.PRODUTO)) descricao, m.QUANTIDADE quantidade, m.TOTAL valor
		FROM ${b.PRI()}.mvto_produtos m LEFT JOIN ${b.PUB()}.cad_prod p ON p.CODIGO = m.PRODUTO WHERE m.CHAVE_MVTO = :codigo AND m.TIPO = 'F' ORDER BY m.ITEM`, { codigo: n(codigo) });
	return {
		codigo: n(l.codigo), filial: n(l.filial), numero: n(l.numero), serie: texto(l.serie), cliente: l.cli_for === 'F' ? 0 : n(l.cliente), vendedor: n(l.vendedor),
		cancelada: l.cancelada === 'S' || ['C', 'D'].includes(l.situacao), entrada: texto(l.ent_sai).toUpperCase() === 'E', situacao: texto(l.situacao), chave: texto(l.chave),
		transportadora: n(l.transportadora), transportadora_nome: texto(l.transportadora_nome), peso: n(l.peso), total_produtos: r2(l.total_produtos),
		adicional: texto(l.adicional), declarar: texto(l.declarar),
		embalagem: { tipo: texto(l.tipo), altura: n(l.altura), largura: n(l.largura), comprimento: n(l.comprimento), diametro: n(l.diametro) },
		cadastro: { nome: texto(l.nome), documento: texto(l.documento), email: texto(l.email) },
		informado: { nome: texto(l.nome_dest), documento: texto(l.doc_dest), email: texto(l.email_dest) },
		destinatario: {
			nome: texto(l.nome), documento: texto(l.documento), email: texto(l.email).split(/[;,\s]/)[0], logradouro: texto(l.logradouro), numero: texto(l.numero_end),
			complemento: texto(l.complemento), bairro: texto(l.bairro), cidade: texto(l.cidade), uf: texto(l.uf), cep: texto(l.cep),
		},
		itens: itens.map((i) => ({ descricao: texto(i.descricao), quantidade: n(i.quantidade), valor: r2(i.valor) })),
	};
}

/** Configuração que envia a nota. Com contrato do cliente ativo, ajusta também o destinatário da nota (como o desktop). */
async function config(nf) {
	const [[e], [v], [c]] = await Promise.all([
		b.consultar(`SELECT CORREIO_ATIVO ativo, CNPJ cnpj, EMAIL email, ID_CORREIO_API usuario, SENHA_CORREIO_API senha, CORREIO_NUMERO_CARTAO_POSTAGEM cartao, TOKEN_CORREIO_API token,
			${DATA_HORA('VALIDADE_TOKEN_CORREIO_API')} validade, CORREIO_NOME_REMETENTE nome, CORREIO_LOGRADOURO_REMETENTE logradouro, CORREIO_NUMERO_REMETENTE numero,
			CORREIO_COMPLEMENTO_REMETENTE complemento, CORREIO_BAIRRO_REMETENTE bairro, CORREIO_CIDADE_REMETENTE cidade, CORREIO_ESTADO_REMETENTE uf, CORREIO_CEP_ORIGEM cep,
			GERAR_PLP_AUTOMATICA_CORREIOS plp, LOGISTICA_REVERSA_ATIVA reversa, INFORMAR_DIAMETRO_CORREIO_API diametro FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: nf.filial }),
		b.consultar(`SELECT TRIM(CODIGO_SERVICO_CORREIO) servico, TRIM(SERVICO_ADICIONAL) adicional, DECLARAR_VALOR declarar FROM ${b.PRI()}.empresa_transportadora_correios
			WHERE EMPRESA_ID = :f AND TRANSPORTADORA_ID = :t LIMIT 1`, { f: nf.filial, t: nf.transportadora }),
		nf.cliente ? b.consultar(`SELECT i.*, ${DATA_HORA('i.VALIDADE_TOKEN_CORREIO_API')} validade FROM ${b.PRI()}.integracao_cliente_correio_api i WHERE i.CLIENTE_ID = :c AND i.ATIVO = 'S' ORDER BY i.ID LIMIT 1`, { c: nf.cliente }) : [],
	]);
	const emp = e || {};
	const contrato = c ? {
		id: n(c.ID), cliente: n(c.CLIENTE_ID), cobrar: c.GERAR_CONTA_RECEBER === 'S', acrescimo: n(c.PERCENTUAL_SPREAD), dias_vencimento: n(c.DIAS_VENCIMENTO_CONTA_RECEBER),
		filial: c.EMPRESA_NOTA_FISCAL_CONTA_RECEBER === 'S' ? nf.filial : n(c.EMPRESA_CONTA_RECEBER_ID) || nf.filial, tipo_recebimento: n(c.TIPO_RECEBIMENTO_ID),
		plano: n(c.PLANO_FINANCEIRO_ID), centro: n(c.CENTRO_CUSTO_ID), projeto: n(c.PROJETO_ID), atividade: n(c.ATIVIDADE_ID),
	} : null;
	const acesso = c ? { usuario: c.ID_CORREIO_API, senha: c.SENHA_CORREIO_API, cartao: c.CARTAO_POSTAGEM, token: c.TOKEN_CORREIO_API, validade: c.validade } : emp;
	const usuario = texto(acesso.usuario);
	const senha = texto(acesso.senha);
	const cartao = texto(acesso.cartao);
	const servico = v || {};
	const remetente = c ? {
		nome: texto(c.NOME_REMETENTE), logradouro: texto(c.LOGRADOURO_REMETENTE), numero: texto(c.NUMERO_REMETENTE), complemento: texto(c.COMPLEMENTO_REMETENTE),
		bairro: texto(c.BAIRRO_REMETENTE), cidade: texto(c.CIDADE_REMETENTE), uf: texto(c.ESTADO_REMETENTE), cep: texto(c.CEP_REMETENTE),
	} : Object.fromEntries(['nome', 'logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'uf', 'cep'].map((k) => [k, texto(emp[k])]));
	return {
		// Ligada só com o acesso da empresa preenchido: muitas bases têm a opção marcada sem usar (mesma regra do catálogo de integrações)
		ativa: n(emp.ativo) === 1 && !!(texto(emp.usuario) && texto(emp.senha) && texto(emp.cartao)), contrato, usuario, senha, cartao, token: texto(acesso.token), validade: texto(acesso.validade), tem_acesso: !!(usuario && senha && cartao),
		servico: texto(servico.servico), servico_adicional: nf.adicional || texto(servico.adicional), declarar_valor: (nf.declarar || servico.declarar) === 'S',
		remetente: { ...remetente, documento: texto(emp.cnpj), email: texto(emp.email).split(/[;,\s]/)[0] },
		plp_automatica: emp.plp === 'S', logistica_reversa: emp.reversa === 'S', informar_diametro: emp.diametro === 'S', filial: nf.filial,
	};
}

/** Nota e configuração prontas para o envio. No contrato do cliente, quem recebe é o destinatário informado na nota. */
async function carregar(codigo) {
	const nf = await nota(codigo);
	if (!nf) return null;
	const conf = await config(nf);
	if (conf.contrato) Object.assign(nf.destinatario, { nome: nf.informado.nome, documento: nf.informado.documento, email: nf.informado.email.split(/[;,\s]/)[0] });
	return { nota: nf, config: conf };
}

async function gravarToken(conf, { token, validade }) {
	const v = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(validade) ? validade : null;
	const onde = conf.contrato ? `${b.PRI()}.integracao_cliente_correio_api SET TOKEN_CORREIO_API = :token, VALIDADE_TOKEN_CORREIO_API = :v WHERE ID = :id`
		: `${b.PRI()}.empresas SET TOKEN_CORREIO_API = :token, VALIDADE_TOKEN_CORREIO_API = :v WHERE FILIAL = :id`;
	await b.executar(`UPDATE ${onde}`, { token, v, id: conf.contrato ? conf.contrato.id : conf.filial });
}

/** Etiquetas da nota, da mais nova para a mais antiga (sem o PDF e o HTML, que são grandes). */
async function etiquetas(codigo) {
	const l = await b.consultar(`
		SELECT CODIGO id, TRIM(COD_RASTREIO) codigo, TRIM(IFNULL(PLP_CORREIOS_ID, '')) pre_postagem, TRIM(IFNULL(RECIBO_ETIQUETA_CORREIOS_ID, '')) recibo, IFNULL(ETIQUETA_CORREIOS, '') <> '' pdf,
		       IFNULL(DECLARACAO_CONTEUDO_CORREIOS, '') <> '' declaracao, ETIQUETA_CORREIO_IMPRESSA impressa, VALOR_FRETE_API frete, CONTA_RECEBER_ID titulo, ${DATA_HORA('DATA_COLETA')} gerada_em
		  FROM ${b.PRI()}.codigo_rastreamento
		 WHERE COD_NF = :codigo AND (IFNULL(PLP_CORREIOS_ID, '') <> '' OR IFNULL(RECIBO_ETIQUETA_CORREIOS_ID, '') <> '') ORDER BY CODIGO DESC`, { codigo: n(codigo) });
	return l.map((x) => ({
		id: n(x.id), codigo: x.codigo || '', pre_postagem: x.pre_postagem, recibo: x.recibo, tem_pdf: n(x.pdf) === 1, tem_declaracao: n(x.declaracao) === 1,
		impressa: x.impressa === 'S', frete: r2(x.frete), titulo: n(x.titulo), gerada_em: x.gerada_em || '',
	}));
}

async function conteudo(id, coluna) {
	const [l] = await b.consultar(`SELECT ${coluna} v FROM ${b.PRI()}.codigo_rastreamento WHERE CODIGO = :id`, { id });
	return texto(l && l.v);
}
const COLUNAS = { recibo: 'RECIBO_ETIQUETA_CORREIOS_ID', pdf: 'ETIQUETA_CORREIOS', declaracao: 'DECLARACAO_CONTEUDO_CORREIOS', impressa: 'ETIQUETA_CORREIO_IMPRESSA', frete: 'VALOR_FRETE_API', titulo: 'CONTA_RECEBER_ID' };
function atualizar(id, campos, t = null) {
	const k = Object.keys(campos);
	return b.executar(`UPDATE ${b.PRI()}.codigo_rastreamento SET ${k.map((c) => `${COLUNAS[c]} = :${c}`).join(', ')} WHERE CODIGO = :id`, { ...campos, id }, t);
}

const historico = (id, usuario, descricao, t = null) => b.inserir(`INSERT INTO ${b.PRI()}.historico_codigo_rastreamento
	(CODIGO_RASTREAMENTO_ID, USUARIO_ID, DATA_HORA_ACAO, DATA_HORA_ARQUIVO, ORIGEM_ACAO, TIPO_ACAO, DESCRICAO) VALUES (:id, :usuario, :agora, :agora, 'INTEGRACAO', 'Integração Correios', :descricao)`,
{ id, usuario: n(usuario), descricao, agora: Object.values(b.agora()).join(' ') }, t);

/** Grava a pré-postagem criada nos Correios (rastreio, histórico e, se pedido, a pré-lista de postagem). */
async function gravarPrePostagem({ nf, conf, id, codigo, usuario, anteriores }) {
	return b.emTransacao(null, async (t) => {
		const { data, hora } = b.agora();
		const agora = `${data} ${hora}`;
		// A anterior continua gravada, mas não entra mais em pré-lista nova
		for (const a of anteriores) {
			await b.executar(`UPDATE ${b.PRI()}.codigo_rastreamento SET INTEGRACAO_CORREIOS = 'N' WHERE CODIGO = :id`, { id: a.id }, t);
			await historico(a.id, usuario, `ETIQUETA SUBSTITUIDA PELO CODIGO DE RASTREIO ${codigo}`, t);
		}
		const rastreio = await b.inserir(`INSERT INTO ${b.PRI()}.codigo_rastreamento
			(COD_NF, COD_ORCAMENTO, COD_RASTREIO, DATA_COLETA, DATA_PREVISAO_ENTREGA, DATA_CADASTRO, OBSERVACOES, INTEGRACAO_CORREIOS, PLP_CORREIOS_ID)
			VALUES (:nota, 0, :codigo, :agora, DATE_ADD(:agora, INTERVAL 1 DAY), :agora, '', 'S', :pre)`, { nota: nf.codigo, codigo, agora, pre: id }, t);
		await historico(rastreio, usuario, `CODIGO DE RASTREIO ${codigo} GERADO AO INTEGRAR COM A API DOS CORREIOS (${nf.peso} KG)`, t);
		if (conf.plp_automatica) {
			const lista = await b.inserir(`INSERT INTO ${b.PRI()}.pre_lista_postagem_objetos (DATA_CADASTRO) VALUES (:data)`, { data }, t);
			await b.inserir(`INSERT INTO ${b.PRI()}.item_pre_lista_postagem_objetos (PRE_LISTA_POSTAGEM_OBJETOS_ID, CODIGO_RASTREAMENTO_ID) VALUES (:lista, :rastreio)`, { lista, rastreio }, t);
		}
		await b.executar(`DELETE FROM ${b.PRI()}.pendencias_integracao WHERE API = 'CORREIOS' AND OBJETO = 'RASTREIO_TRANSPORTADORA' AND ID_OBJETO = :nota`, { nota: nf.codigo }, t);
		return n(rastreio);
	});
}

const gravarEmbalagem = (codigo, e) => b.executar(`UPDATE ${b.PRI()}.cad_nf SET TIPO_EMBALAGEM_CORREIOS = :tipo, ALTURA_EMBALAGEM_CORREIOS = :altura, LARGURA_EMBALAGEM_CORREIOS = :largura,
	COMPRIMENTO_EMBALAGEM_CORREIOS = :comprimento, DIAMETRO_EMBALAGEM_CORREIOS = :diametro WHERE CODIGO = :codigo`, { ...e, codigo });

/** Embalagens cadastradas na empresa, a padrão primeiro. */
async function embalagens(filial) {
	const l = await b.consultar(`SELECT ID id, TIPO_EMBALAGEM tipo, ALTURA altura, LARGURA largura, COMPRIMENTO comprimento, DIAMETRO diametro, PADRAO padrao
		FROM ${b.PRI()}.embalagens_correios_empresa WHERE EMPRESA_ID = :filial ORDER BY PADRAO = 'S' DESC, TIPO_EMBALAGEM, ID`, { filial }).catch(() => []);
	return l.map((x) => ({ id: n(x.id), tipo: x.tipo, altura: n(x.altura), largura: n(x.largura), comprimento: n(x.comprimento), diametro: n(x.diametro), padrao: x.padrao === 'S' }));
}

/** Falha da geração automática na fila que o desktop também usa. */
const pendencia = (nf, usuario, mensagem) => b.executar(`INSERT INTO ${b.PRI()}.pendencias_integracao
	(OBJETO, ID_OBJETO, DATA_CADASTRO, ID_USUARIO, DATA_INTEGRACAO, API, RESULTADO, PRIORIDADE, EMPRESA_ID, VALOR, tabela_preco_id)
	VALUES ('RASTREIO_TRANSPORTADORA', :nota, NOW(), :usuario, NOW(), 'CORREIOS', :mensagem, 1, :filial, '', 0)
	ON DUPLICATE KEY UPDATE DATA_INTEGRACAO = VALUES(DATA_INTEGRACAO), RESULTADO = VALUES(RESULTADO)`, { nota: nf.codigo, usuario: n(usuario) || null, mensagem, filial: nf.filial });

module.exports = { carregar, gravarToken, etiquetas, conteudo, atualizar, historico, gravarPrePostagem, gravarEmbalagem, embalagens, pendencia };
