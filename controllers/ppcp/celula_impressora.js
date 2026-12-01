const { QueryTypes } = require('sequelize');
const producao = require('../../databases/sq_producao');
const bancoEmpresa = require('../../utils/banco_empresa');
const roteiro = require('../../services/ppcp/roteiro');
const etiqueta = require('../../services/ppcp/etiqueta_termica');
const fila = require('../../services/ppcp/fila_etiquetas');
const albuns = require('../../services/ppcp/albuns_producao');
const { etapaDaCelula } = require('../../services/ppcp/etapa_celula');
const visibilidade = require('../../utils/visibilidade_producao');

/*
 * Impressora de etiquetas da célula de trabalho do usuário logado.
 * A célula vem de cad_vend.CELULA_TRABALHO (publico) e a impressora de celulas_trab.IMPRESSORA_TIPO / IMPRESSORA_ENDERECO
 * (script CELULA_TRABALHO_IMPRESSORA do SAX). Sem as colunas no banco, responde sem impressora.
 * O envio da etiqueta é feito pela API (o celular pode estar fora da rede da impressora) e só para o endereço
 * cadastrado na célula do usuário: o endereço nunca vem da requisição.
 */
const PUBLICO = bancoEmpresa.banco('publico');
const PRODUCAO = bancoEmpresa.banco('producao');

async function impressoraDoUsuario(userId) {
	const temLinguagem = await roteiro.temColuna('celulas_trab', 'IMPRESSORA_LINGUAGEM');
	const temImpressora = (await roteiro.temColuna('celulas_trab', 'IMPRESSORA_TIPO')) && (await roteiro.temColuna('celulas_trab', 'IMPRESSORA_ENDERECO'));
	const [r] = await producao.query(
		`SELECT v.CELULA_TRABALHO celula, TRIM(c.NOME) celula_nome${temImpressora ? ", IF(c.IMPRESSORA_TIPO IN ('IP', 'API'), c.IMPRESSORA_TIPO, 'LOCAL') impressora_tipo, TRIM(c.IMPRESSORA_ENDERECO) impressora_endereco" : ''}${temImpressora && temLinguagem ? ", IF(c.IMPRESSORA_LINGUAGEM IN ('ESCPOS', 'PPLA'), c.IMPRESSORA_LINGUAGEM, 'ZPL') impressora_linguagem" : ''}
		 FROM ${PUBLICO}.cad_vend v LEFT JOIN ${PRODUCAO}.celulas_trab c ON c.CODIGO = v.CELULA_TRABALHO
		 WHERE v.CODIGO = :usuario LIMIT 1`,
		{ type: QueryTypes.SELECT, replacements: { usuario: Number(userId) || 0 } }
	);
	return {
		celula: Number(r && r.celula) || 0,
		celula_nome: (r && r.celula_nome) || '',
		impressora_tipo: (r && r.impressora_tipo) || '',
		impressora_endereco: (r && r.impressora_endereco) || '',
		// Padrão da célula (Células de trabalho > Impressora > Linguagem); vazio quando o banco ainda não tem a coluna
		impressora_linguagem: (r && r.impressora_linguagem) || '',
	};
}

/** GET /celula_trabalho/impressora/usuario */
module.exports.doUsuario = async function (req, res) {
	try {
		res.json(await impressoraDoUsuario(req.userId));
	} catch (erro) {
		console.error('Erro ao buscar a impressora da célula do usuário:', erro);
		res.status(500).json({ message: 'Não foi possível consultar a impressora da célula.' });
	}
};

const texto = (v, max) => String(v === undefined || v === null ? '' : v).trim().slice(0, max);

/** O que identifica a etiqueta na fila e no log: "Álbum 001 | arquivo.jpg" (vazio quando não é de álbum). */
const identificacao = (e) => (e.album ? `Álbum ${e.album}${e.arquivo ? ` | ${e.arquivo}` : ''}`.slice(0, 80) : '');

/**
 * POST /celula_trabalho/impressora/imprimir
 * A etiqueta é da OP/produto (não da etapa). Corpo:
 *   { cod_barras, produto, cliente ("código - nome"), os (cad_orca.CODIGO), op (producoes.CODIGO), copias (1-500), linguagem }
 *   modo (opcional):
 *     'op' (padrão)    uma etiqueta da OP
 *     'albuns'         uma etiqueta por álbum da pasta de produção (menos a PDF)
 *     'album'          uma etiqueta do álbum `album`
 *     'arquivos_album' uma etiqueta por arquivo (JPG/JPEG/PNG) do álbum `album`
 *     'arquivos_todos' uma etiqueta por arquivo de todos os álbuns
 *   Nos modos de álbum vale `producao_id` (a OP): a API lê a pasta do servidor e confere os nomes no disco.
 *   `copias` é por etiqueta. Sem limite de quantidade: é o que existe na pasta.
 * Código de barras: se a célula do usuário (cad_vend.CELULA_TRABALHO) tem etapa na OP, vale o código dessa etapa
 * (apontamento.COD_BARRAS, mesmo finalizada; uma só); senão, o ID da OP. É a API que decide: o `cod_barras` enviado só
 * vale quando não há OP informada ou a célula não está na OP.
 * A linguagem (ZPL, ESC/POS ou PPLA) é a cadastrada na célula; só sem ela vale a enviada.
 * Monta os comandos e envia (IP) ou coloca na fila do serviço (API) da impressora da célula do usuário.
 */
module.exports.imprimir = async function (req, res) {
	try {
		const b = req.body || {};
		const modo = b.modo === undefined || b.modo === null || b.modo === '' ? 'op' : String(b.modo);
		if (modo !== 'op' && !albuns.MODOS.includes(modo)) return res.status(422).json({ message: 'Tipo de impressão inválido.' });
		const porAlbum = modo !== 'op';

		let producaoId = 0;
		let codBarras;
		if (porAlbum) {
			producaoId = Number(b.producao_id);
			if (!Number.isSafeInteger(producaoId) || producaoId <= 0) return res.status(422).json({ message: 'Informe a ordem de produção (producao_id).' });
			codBarras = String(producaoId);
		} else {
			codBarras = texto(b.cod_barras, 60);
			if (!/^[A-Za-z0-9._\-]{1,60}$/.test(codBarras)) return res.status(422).json({ message: 'Código de barras da etiqueta inválido.' });
		}
		const copias = Math.min(Math.max(parseInt(b.copias, 10) || 1, 1), 500);

		const imp = await impressoraDoUsuario(req.userId);
		// A linguagem é a cadastrada na célula; só sem ela (banco sem a coluna) vale a enviada pela tela
		const linguagem = String(imp.impressora_linguagem || b.linguagem || 'ZPL').toUpperCase();
		if (!etiqueta.LINGUAGENS.includes(linguagem)) return res.status(422).json({ message: 'Tipo de impressora inválido (use ZPL, ESCPOS ou PPLA).' });
		if (!imp.celula) return res.status(422).json({ message: 'O seu usuário não tem célula de trabalho cadastrada (Colaboradores).' });
		if (!imp.impressora_endereco) return res.status(422).json({ message: `A célula "${imp.celula_nome}" não tem impressora cadastrada (Células de trabalho > Impressora).` });
		if (imp.impressora_tipo !== 'IP' && imp.impressora_tipo !== 'API') {
			return res.status(422).json({ message: `A impressora da célula "${imp.celula_nome}" é do tipo LOCAL (ligada a um computador): a API só envia para impressoras de rede (IP) ou para o serviço de impressão (API).` });
		}

		// Código de barras: o da etapa da célula do usuário nesta OP; sem ela (usuário sem célula ou célula fora da OP), o ID da OP
		let origemCodigo = 'op';
		const opId = porAlbum ? producaoId : Number(b.producao_id) || Number(b.op) || 0;
		if (opId > 0 && imp.celula && (porAlbum || (await visibilidade.liberada(req, opId, { proprias: true })))) {
			const etapa = await etapaDaCelula(opId, imp.celula);
			const codigoEtapa = etapa ? texto(etapa.cod_barras, 60) : '';
			if (/^[A-Za-z0-9._\-]{1,60}$/.test(codigoEtapa)) {
				codBarras = codigoEtapa;
				origemCodigo = 'etapa';
			}
		}

		const base = {
			cod_barras: codBarras,
			produto: texto(b.produto, 200),
			cliente: texto(b.cliente, 200),
			os: texto(b.os, 40),
			op: texto(b.op, 20) || (porAlbum ? String(producaoId) : ''),
		};

		let etiquetas = [base];
		if (porAlbum) {
			if (!(await visibilidade.liberada(req, producaoId, { proprias: true }))) {
				return res.status(404).json({ message: `Ordem de produção ${producaoId} não encontrada.` });
			}
			const pedidos = await require('./ordens_producao_consulta').interno.lerPedidos(producaoId);
			const lista = albuns.itens(await albuns.listar(producaoId, pedidos), modo, b.album);
			etiquetas = lista.map((item) => ({ ...base, album: item.album, arquivo: item.arquivo }));
		}
		const comandos = etiquetas.map((e) => etiqueta.montar(linguagem, e, copias));
		const total = etiquetas.length * copias;
		const detalhe = porAlbum ? `${etiquetas.length} etiqueta(s) de álbum${copias > 1 ? `, ${copias} cópia(s) cada` : ''}` : `${copias} etiqueta(s)`;

		// Tipo API: não envia na hora. As etiquetas entram na fila do serviço e o agente de impressão (agente-impressao)
		// busca as pendentes, imprime na impressora local ou de rede dele e confirma.
		if (imp.impressora_tipo === 'API') {
			const servico = fila.nomeDoServico(imp.impressora_endereco);
			if (!servico) {
				return res.status(422).json({ message: `O nome do serviço de impressão da célula "${imp.celula_nome}" é inválido (use letras, números, ponto, sublinhado e hífen, até 50 caracteres). Corrija em Células de trabalho > Impressora.` });
			}
			if (!(await fila.existeTabela())) {
				return res.status(422).json({ message: 'O banco desta empresa ainda não tem a fila de etiquetas (scripts_banco/script_fila_etiquetas.sql).' });
			}
			const filaIds = [];
			for (let k = 0; k < etiquetas.length; k++) {
				const e = etiquetas[k];
				const id = await fila.enfileirar({
					servico, celulaId: imp.celula, usuarioId: req.userId, linguagem,
					etiqueta: { cod_barras: e.cod_barras, produto: e.produto, producao: [e.os ? `OS ${e.os}` : '', e.op ? `OP ${e.op}` : ''].filter(Boolean).join('  '), cliente: e.cliente, operacao: identificacao(e) },
					copias, comandos: comandos[k],
				});
				filaIds.push(Number(id));
			}
			return res.json({
				success: true,
				enfileirada: true,
				fila_id: filaIds[0],
				fila_ids: filaIds,
				etiquetas: etiquetas.length,
				total,
				codigo_barras: codBarras,
				origem_codigo: origemCodigo,
				message: `${detalhe} na fila do serviço "${servico}" (célula ${imp.celula_nome}). Saem em até 1 minuto, quando o agente de impressão buscar a fila.`,
				celula: imp.celula_nome,
				impressora: `serviço ${servico}`,
			});
		}

		const destino = await etiqueta.enviar(imp.impressora_endereco, Buffer.concat(comandos));
		res.json({ success: true, message: `${detalhe} enviada(s) para a impressora da célula ${imp.celula_nome}.`, celula: imp.celula_nome, impressora: `${destino.host}:${destino.porta}`, copias, etiquetas: etiquetas.length, total, codigo_barras: codBarras, origem_codigo: origemCodigo });
	} catch (erro) {
		if (erro instanceof etiqueta.ErroImpressora || erro instanceof albuns.ErroAlbum) return res.status(erro.status).json({ message: erro.message });
		console.error('Erro ao imprimir a etiqueta:', erro);
		res.status(500).json({ message: 'Não foi possível enviar a etiqueta para a impressora.' });
	}
};
