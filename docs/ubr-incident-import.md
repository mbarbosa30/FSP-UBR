# Importar um incidente da UBR na DGX

Guardar o ZIP ou TAR original em armazenamento privado da UBR. O pacote deve incluir um manifesto nativo, o vídeo da blackbox e o `detections.jsonl` com os registos desse incidente. Num export que entregue estes ficheiros à parte, criar um novo pacote com um manifesto que também registe os ficheiros adicionados e os respetivos SHA-256. A DGX precisa do `ffprobe`.

```sh
python3 gym/import_ubr_incident.py /dados/privados/incident.tar --out /dados/privados/incident-index.json
```

O importador verifica o manifesto e indexa cada deteção pelo relógio monotónico do mesmo arranque. Esta versão aceita vídeo com timestamps no nome, a 10 fps, e um manifesto com uma âncora de relógio válida. Os registos sem correspondência ficam no índice com `video: null`. A idade do frame fica registada em milissegundos. Os 300 ms são a janela padrão de importação para este formato. A revisão ou a avaliação podem usar um limite mais estrito.

Quando o export inclui `detections.truth.jsonl`, repetir com `--check-alignment` para verificar o índice esperado. O ficheiro de referência indica o frame associado ao registo. A precisão do detector requer anotações humanas num conjunto de avaliação.

## Registar os primeiros dados

- Guardar o original e o índice na DGX. O índice contém o SHA-256 do original, as versões do modelo, as contagens e as referências aos frames.
- Usar o primeiro incidente de escritório como teste de regressão da importação. O índice assinala o seu uso para verificação e exclui-o do conjunto de treino.
- Criar uma versão de avaliação de campo com sessões completas, rótulos humanos revistos e um manifesto separado. Fixar os pesos e o perfil do v5. Guardar o hash da versão de dados, dos pesos e da revisão do código com cada resultado.

O índice fica em armazenamento privado. O Observatório pode receber métricas e referências autorizadas após revisão.
