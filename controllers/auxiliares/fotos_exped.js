const Op = require('sequelize').Op;
const FotosExped = require('../../models/auxiliares/fotos_exped');
const Faturamento = require('../../models/financeiro/faturamentos');
const FotosSeparacao = require('../../models/vendas/fotos_separacao');
const helper = require('../../utils/helper.util');
const Parametros = require('../../models/parametro/parametros');
const fs = require('fs').promises;
const path = require('path');

module.exports.getByExpedicao = async function(req, res) {
    try {
        const expedicaoId = req.params.expedicao_id;
        const numeroNF = req.query.numero_nf; // Pegar o numero_nf da query string
        
        if (!expedicaoId) {
            return res.status(400).json({
                success: false,
                message: "ID da expedição é obrigatório"
            });
        }

        if (!numeroNF) {
            return res.status(400).json({
                success: false,
                message: "Número da nota fiscal é obrigatório"
            });
        }

        const decNumeroNF = helper.verificarDecodificarPk(numeroNF);

        // 1. Buscar fotos salvas diretamente na expedição
        const fotosExped = await FotosExped.findAll({
            where: { 
                expedicao_id: expedicaoId,
                [Op.or]: [
                    { numero_nf: decNumeroNF },
                    { numero_nf: numeroNF }
                ]
            },
            order: [['codigo', 'DESC']]
        });

        // 2. Buscar a nota fiscal para identificar o pedido vinculado (cad_nf.PEDIDO = cad_orca.CODIGO)
        let fotosSeparacao = [];
        let pedidoVinculado = null;
        try {
            const nota = await Faturamento.findOne({
                where: {
                    [Op.or]: [
                        { codigo: decNumeroNF },
                        { numero_nf: decNumeroNF }
                    ]
                },
                attributes: ['codigo', 'numero_nf', 'pedido']
            });

            if (nota && nota.pedido && parseInt(nota.pedido, 10) > 0) {
                pedidoVinculado = parseInt(nota.pedido, 10);
                fotosSeparacao = await FotosSeparacao.findAll({
                    where: { orcamento_id: pedidoVinculado, tipo_pedido: 'V' },
                    order: [['codigo', 'ASC']]
                });
            }
        } catch (errNota) {
            console.error("Erro ao buscar pedido da nota para fotos:", errNota.message);
        }

        const fotosComBase64 = [];
        const nomesProcessados = new Set();

        // 3. Processar fotos da Separação de Pedidos (trazidas automaticamente)
        for (let i = 0; i < fotosSeparacao.length; i++) {
            const fotoSep = fotosSeparacao[i];
            if (nomesProcessados.has(fotoSep.nome_arquivo)) continue;
            nomesProcessados.add(fotoSep.nome_arquivo);

            try {
                const base64 = await buscarImagemBase64(fotoSep.nome_arquivo);
                fotosComBase64.push({
                    codigo: fotoSep.codigo,
                    expedicao_id: parseInt(expedicaoId, 10),
                    numero_nf: decNumeroNF,
                    nome_arquivo: fotoSep.nome_arquivo,
                    imagem_base64: base64,
                    origem: 'separacao',
                    origem_label: `Separação (Pedido #${pedidoVinculado})`,
                    orcamento_id: pedidoVinculado,
                    sequencia: fotoSep.sequencia,
                    movimento_pro_orca_id: fotoSep.movimento_pro_orca_id
                });
            } catch (error) {
                console.error(`✗ Erro ao carregar imagem de separação ${fotoSep.nome_arquivo}:`, error.message);
                fotosComBase64.push({
                    codigo: fotoSep.codigo,
                    expedicao_id: parseInt(expedicaoId, 10),
                    numero_nf: decNumeroNF,
                    nome_arquivo: fotoSep.nome_arquivo,
                    imagem_base64: null,
                    erro_imagem: error.message,
                    origem: 'separacao',
                    origem_label: `Separação (Pedido #${pedidoVinculado})`,
                    orcamento_id: pedidoVinculado,
                    sequencia: fotoSep.sequencia,
                    movimento_pro_orca_id: fotoSep.movimento_pro_orca_id
                });
            }
        }

        // 4. Processar fotos adicionadas na própria Expedição
        for (let i = 0; i < fotosExped.length; i++) {
            const foto = fotosExped[i];
            if (nomesProcessados.has(foto.nome_arquivo)) continue;
            nomesProcessados.add(foto.nome_arquivo);

            try {
                const base64 = await buscarImagemBase64(foto.nome_arquivo);
                fotosComBase64.push({
                    ...foto.toJSON(),
                    imagem_base64: base64,
                    origem: 'expedicao',
                    origem_label: 'Expedição'
                });
            } catch (error) {
                console.error(`✗ Erro ao carregar imagem ${foto.nome_arquivo}:`, error.message);
                fotosComBase64.push({
                    ...foto.toJSON(),
                    imagem_base64: null,
                    erro_imagem: error.message,
                    origem: 'expedicao',
                    origem_label: 'Expedição'
                });
            }
        }

        res.json({
            success: true,
            data: fotosComBase64,
            total: fotosComBase64.length,
            message: `Encontradas ${fotosComBase64.length} foto(s) para a expedição ${expedicaoId} e nota ${numeroNF}`
        });

    } catch (error) {
        console.error("Erro ao buscar fotos por expedição:", error);
        return res.status(500).json({
            success: false,
            message: "Erro ao buscar fotos",
            error: error.message
        });
    }
}

async function salvarImagemNoSistema(imagemBase64, nomeArquivo, expedicaoId) {
    try {
        const parametro = await Parametros.findOne({
            attributes: ['FOTOS'],
            raw: true
        });

        if (!parametro || !parametro.FOTOS) {
            console.error('=== ERRO: Coluna FOTOS não encontrada ou vazia ===');
            throw new Error('Coluna "FOTOS" não encontrada ou sem valor definido');
        }

        // CONVERSÃO DO CAMINHO - Se for Buffer, converter para string
        let caminhoBase;
        if (Buffer.isBuffer(parametro.FOTOS)) {
            caminhoBase = parametro.FOTOS.toString('utf8');
        } else {
            caminhoBase = parametro.FOTOS;
        }

        // Limpar possíveis caracteres nulos ou espaços em branco
        caminhoBase = caminhoBase.replace(/\0/g, '').trim();

        // VERIFICAR SE O CAMINHO EXISTE, SE NÃO, CRIAR
        try {
            await fs.access(caminhoBase);
        } catch {
            await fs.mkdir(caminhoBase, { recursive: true });
        }

        // Caminho completo do arquivo (DIRETO NO CAMINHO BASE, SEM SUBPASTA)
        const caminhoCompleto = path.join(caminhoBase, nomeArquivo);

        // Remover o prefixo data:image/...;base64, se existir
        const base64Data = imagemBase64.replace(/^data:image\/\w+;base64,/, '');
        
        // Converter base64 para buffer
        const imageBuffer = Buffer.from(base64Data, 'base64');

        await fs.writeFile(caminhoCompleto, imageBuffer);

        return caminhoCompleto;
    } catch (error) {
        console.error('=== ERRO AO SALVAR IMAGEM ===', error);
        throw error;
    }
}

// Função para buscar imagem e converter para base64
async function buscarImagemBase64(nomeArquivo) {
    try {
        // BUSCA DA COLUNA FOTOS
        const parametro = await Parametros.findOne({
            attributes: ['FOTOS'],
            raw: true
        });

        if (!parametro || !parametro.FOTOS) {
            throw new Error('Coluna "FOTOS" não encontrada');
        }

        // CONVERSÃO DO CAMINHO
        let caminhoBase;
        if (Buffer.isBuffer(parametro.FOTOS)) {
            caminhoBase = parametro.FOTOS.toString('utf8');
        } else {
            caminhoBase = parametro.FOTOS;
        }

        // Limpar caminho
        caminhoBase = caminhoBase.replace(/\0/g, '').trim();

        // Caminho completo do arquivo
        const caminhoImagem = path.join(caminhoBase, nomeArquivo);

        // Verificar se o arquivo existe
        try {
            await fs.access(caminhoImagem);
        } catch {
            throw new Error('Arquivo de imagem não encontrado: ' + nomeArquivo);
        }

        // Ler o arquivo
        const imagemBuffer = await fs.readFile(caminhoImagem);

        // Determinar o tipo MIME baseado na extensão do arquivo
        const extensao = path.extname(nomeArquivo).toLowerCase();
        const tiposMime = {
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.png': 'image/png',
            '.gif': 'image/gif',
            '.bmp': 'image/bmp',
            '.webp': 'image/webp'
        };

        const tipoMime = tiposMime[extensao] || 'image/jpeg';

        // Converter para base64
        const base64 = imagemBuffer.toString('base64');
        const base64String = `data:${tipoMime};base64,${base64}`;

        return base64String;

    } catch (error) {
        console.error('=== ERRO AO BUSCAR IMAGEM ===', error);
        throw error;
    }
}

module.exports.getImagem = async function(req, res) {
    try {
        const { expedicao_id, nome_arquivo } = req.params;

        const parametro = await Parametros.findOne({
            attributes: ['FOTOS'],
            raw: true
        });

        if (!parametro || !parametro.FOTOS) {
            console.error('=== ERRO: Coluna FOTOS não encontrada ===');
            return res.status(404).json({
                success: false,
                message: 'Coluna "FOTOS" não encontrada'
            });
        }

        // CONVERSÃO DO CAMINHO - Se for Buffer, converter para string
        let caminhoBase;
        if (Buffer.isBuffer(parametro.FOTOS)) {
            caminhoBase = parametro.FOTOS.toString('utf8');
        } else {
            caminhoBase = parametro.FOTOS;
        }

        // Limpar possíveis caracteres nulos
        caminhoBase = caminhoBase.replace(/\0/g, '').trim();

        const caminhoImagem = path.join(caminhoBase, `expedicao_${expedicao_id}`, nome_arquivo);

        // Verificar se o arquivo existe
        try {
            await fs.access(caminhoImagem);
        } catch {
            console.error('Arquivo não encontrado:', caminhoImagem);
            return res.status(404).json({
                success: false,
                message: 'Imagem não encontrada'
            });
        }

        // Determinar o tipo MIME baseado na extensão do arquivo
        const extensao = path.extname(nome_arquivo).toLowerCase();
        const tiposMime = {
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.png': 'image/png',
            '.gif': 'image/gif',
            '.bmp': 'image/bmp',
            '.webp': 'image/webp'
        };

        const tipoMime = tiposMime[extensao] || 'image/jpeg';

        // Ler e enviar a imagem
        const imagemBuffer = await fs.readFile(caminhoImagem);
        
        res.set('Content-Type', tipoMime);
        res.send(imagemBuffer);

    } catch (error) {
        console.error('=== ERRO AO SERVIR IMAGEM ===', error);
        return res.status(500).json({
            success: false,
            message: 'Erro ao carregar imagem',
            error: error.message
        });
    }
}

module.exports.index = async function(req, res) {
	if (typeof req.query.offset === 'undefined') {
		var offset = 0;
	} else {
		var offset = parseInt(req.query.offset);
	}
	if (typeof req.query.limit === 'undefined') {
		var limit = 100;
	} else {
		var limit = parseInt(req.query.limit);
	}

	var campo = "codigo";
	var ordem = "desc";
	if (typeof req.query.ordem !== 'undefined') {
		var req_ordem = JSON.parse(req.query.ordem);
		if (typeof req_ordem[0].campo !== 'undefined') {
			campo = req_ordem[0].campo;
		}
		if (typeof req_ordem[0].ordem !== 'undefined') {
			var ordem = req_ordem[0].ordem;
		}
	}

	var where = [];
	if (typeof req.query.texto !== 'undefined' && req.query.texto != '') {
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, nome: { [Op.like]: `%${req.query.texto}%` } } });
	}
	if ((typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') || (typeof req.query.data_final !== 'undefined' && req.query.data_final != '')) {
		if (typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } } });
		}
		if (typeof req.query.data_final !== 'undefined' && req.query.data_final != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.lte]: `${req.query.data_final}` } } });
		}
	}
	if (typeof req.query.ativo !== 'undefined' && req.query.ativo != '') {
		where.push({ ativo: `${req.query.ativo}` });
	}
	if (typeof req.query.numero_nf !== 'undefined' && req.query.numero_nf != '') {
		const decNf = helper.verificarDecodificarPk(req.query.numero_nf);
		where.push({
			[Op.or]: [
				{ numero_nf: decNf },
				{ numero_nf: req.query.numero_nf }
			]
		});
	}
	if (typeof req.query.expedicao_id !== 'undefined' && req.query.expedicao_id != '') {
		where.push({ expedicao_id: req.query.expedicao_id });
	}

	let fotos_exped = null;
	let order_obj = [[campo, ordem]];
	if (campo.includes("empresa.")) {
		campo = campo.split(".")[1];
		order_obj = [[Empresa, campo, ordem]];
    }
	if (limit == -1)
		fotos_exped = await FotosExped.findAll({ where: where, order: order_obj });
	else
    fotos_exped = await FotosExped.findAll({ where: where, offset: offset, limit: limit, order: order_obj});

	// Se for consulta por nota específica, verifica se a nota tem pedido vinculado na tabela cad_nf
	let fotosSeparacaoData = [];
	if (typeof req.query.numero_nf !== 'undefined' && req.query.numero_nf != '') {
		try {
			const decNf = helper.verificarDecodificarPk(req.query.numero_nf);
			const nota = await Faturamento.findOne({
				where: {
					[Op.or]: [
						{ codigo: decNf },
						{ numero_nf: decNf }
					]
				},
				attributes: ['codigo', 'numero_nf', 'pedido']
			});

			if (nota && nota.pedido && parseInt(nota.pedido, 10) > 0) {
				const fotosSep = await FotosSeparacao.findAll({
					where: { orcamento_id: parseInt(nota.pedido, 10), tipo_pedido: 'V' },
					order: [['codigo', 'ASC']]
				});

				fotosSeparacaoData = fotosSep.map(f => ({
					codigo: f.codigo,
					expedicao_id: req.query.expedicao_id ? parseInt(req.query.expedicao_id, 10) : null,
					numero_nf: decNf,
					nome_arquivo: f.nome_arquivo,
					origem: 'separacao',
					origem_label: `Separação (Pedido #${nota.pedido})`,
					orcamento_id: parseInt(nota.pedido, 10),
					sequencia: f.sequencia
				}));
			}
		} catch (errSepIndex) {
			console.error("Erro ao carregar fotos de separação no index de fotos_exped:", errSepIndex.message);
		}
	}

	const nomesExped = new Set((fotos_exped || []).map(f => f.nome_arquivo));
	const fotosSepFiltradas = fotosSeparacaoData.filter(f => !nomesExped.has(f.nome_arquivo));
	const fotosFinais = [...(fotos_exped || []), ...fotosSepFiltradas];

	const fotos_exped_count = await FotosExped.count({ where });
	res.json({ "total": fotos_exped_count + fotosSepFiltradas.length, "data": fotosFinais });
}

module.exports.read = async function(req, res) {
    const fotos_exped = await FotosExped.findOne({ 
        where: { 
            codigo: helper.verificarDecodificarPk(req.params.id) 
        },
        raw: true
    });

    if (!fotos_exped) {
        return res.status(404).json({
            success: false,
            message: "Registro não encontrado"
        });
    }

    res.json({
        success: true,
        data: fotos_exped
    });
}

module.exports.create = async function(req, res) {
  try {
    // Se for criação única (não array)
    if (!Array.isArray(req.body)) {
      const { imagem_base64, nome_arquivo, expedicao_id, ...outrosDados } = req.body;

      // Salvar a imagem no sistema de arquivos
      let caminhoArquivo = null;
      if (imagem_base64 && nome_arquivo && expedicao_id) {
        caminhoArquivo = await salvarImagemNoSistema(imagem_base64, nome_arquivo, expedicao_id);
      }

      // Criar registro no banco de dados
      const dadosFoto = {
        ...outrosDados,
        expedicao_id,
        nome_arquivo,
        caminho_arquivo: caminhoArquivo // Salvar o caminho onde a imagem foi armazenada
      };

      const fotos_exped = await FotosExped.create(dadosFoto);
      
      return res.status(201).json({
        success: true,
        data: fotos_exped,
        message: "Registro criado com sucesso"
      });
    } 
    else {
      // Para criação em lote (array), processar cada item
      const created = [];
      const errors = [];

      for (const item of req.body) {
        try {
          const { imagem_base64, nome_arquivo, expedicao_id, ...outrosDados } = item;

          // Salvar a imagem no sistema de arquivos
          let caminhoArquivo = null;
          if (imagem_base64 && nome_arquivo && expedicao_id) {
            caminhoArquivo = await salvarImagemNoSistema(imagem_base64, nome_arquivo, expedicao_id);
          }

          // Criar registro no banco de dados
          const dadosFoto = {
            ...outrosDados,
            expedicao_id,
            nome_arquivo,
            caminho_arquivo: caminhoArquivo
          };

          const fotoCriada = await FotosExped.create(dadosFoto);
          created.push(fotoCriada);

        } catch (error) {
          errors.push({
            item: item,
            error: error.message
          });
        }
      }

      return res.status(201).json({
        success: true,
        data: created,
        errors: errors,
        message: `${created.length} registro(s) criado(s) com sucesso, ${errors.length} erro(s)`
      });
    }
  } catch (error) {
    console.error("Erro ao criar registro:", error);
    return res.status(500).json({
      success: false,
      message: "Erro ao criar registro",
      error: error.message
    });
  }
}

module.exports.update = async function (req, res) {
    try {
        // Verificar se é uma atualização em lote (array) ou única (objeto)
        const isBulkUpdate = Array.isArray(req.body);
        
        if (isBulkUpdate) {
            // ATUALIZAÇÃO EM LOTE
            const updates = req.body;
            
            if (!updates || updates.length === 0) {
                return res.status(400).send({
                    message: "Nenhum dado fornecido para atualização em lote."
                });
            }

            const results = [];
            const errors = [];

            // Processar cada atualização
            for (const updateData of updates) {
                try {
                    if (!updateData.codigo) {
                        errors.push({
                            item: updateData,
                            error: "Código do item não fornecido"
                        });
                        continue;
                    }

                    const foundItem = await FotosExped.findOne({ 
                        where: { codigo: helper.verificarDecodificarPk(updateData.codigo) } 
                    });

                    if (!foundItem) {
                        errors.push({
                            item: updateData,
                            error: `Foto ${updateData.codigo} não encontrado.`
                        });
                        continue;
                    }

                    // Remover o campo codigo do updateData para evitar tentativa de atualizar a PK
                    const { codigo, ...updateFields } = updateData;

                    await foundItem.update(updateFields);
                    
                    results.push({
                        codigo: updateData.codigo,
                        message: `Foto ${updateData.codigo} atualizado com sucesso.`
                    });

                } catch (error) {
                    errors.push({
                        item: updateData,
                        error: `Erro ao atualizar Foto ${updateData.codigo}: ${error.message}`
                    });
                }
            }

            // Retornar resposta com resultados e erros
            return res.send({
                success: true,
                total: updates.length,
                updated: results.length,
                failed: errors.length,
                results: results,
                errors: errors
            });

        } else {
            // ATUALIZAÇÃO ÚNICA (código original)
            const id = req.params.id;

            const foundItem = await FotosExped.findOne({ 
                where: { codigo: helper.verificarDecodificarPk(id) } 
            });
            
            if (!foundItem) {
                return res.status(404).send({
                    message: `Foto ${id} não encontrado.`
                });
            }

            await foundItem.update(req.body)
                .then(num => {
                    if (num) {
                        res.send({
                            message: `Foto ${id} atualizada com sucesso.`
                        });
                    } else {
                        res.status(404).send({
                            message: `Foto ${id} não foi encontrada.`
                        });
                    }
                })
                .catch(err => {
                    res.status(500).send({
                        message: `Erro na atualização da(s) Foto(s) ${id}: ${err.message}`
                    });
                });
        }

    } catch (error) {
        console.error("Erro geral no processo de atualização:", error);
        res.status(500).send({
            message: "Erro interno no servidor durante a atualização."
        });
    }
};

// Modificar a função delete para remover também o arquivo físico
module.exports.delete = async function(req, res) {
    const id = req.params.id;
    var list_ids = [];
    id.split(',').forEach(function (value) {
        list_ids.push(helper.verificarDecodificarPk(value));
    });

    try {
        // Buscar os registros antes de deletar para obter os caminhos dos arquivos
        const fotos = await FotosExped.findAll({ 
            where: { codigo: { [Op.in]: list_ids } } 
        });

        // Deletar os arquivos físicos
        for (const foto of fotos) {
            if (foto.caminho_arquivo) {
                try {
                    await fs.unlink(foto.caminho_arquivo);
                } catch (error) {
                    console.warn(`Não foi possível remover o arquivo físico: ${foto.caminho_arquivo}`, error);
                }
            }
        }

        // Deletar os registros do banco
        const num = await FotosExped.destroy({ where: { codigo: { [Op.in]: list_ids } }});
        
        if (num > 0) {
            res.send({
                message: `Foto(s) ${id} removida(s).`
            });
        } else {
            res.send({
                message: `Foto(s) ${id} não encontrada(s)!`
            });
        }
    } catch (err) {
        res.status(500).send({
            message: "Erro na remoção da(s) Foto(s) " + id
        });
    }
}